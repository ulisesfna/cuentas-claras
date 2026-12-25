"""Paso 2 de la compilación del APK: adapta el proyecto Android que crea `npx cap add android`.

· Código nativo de las actualizaciones y del widget (carpeta nativo/) y su registro en el manifiesto.
· Widget de la pantalla de inicio (balance del mes con − y +): diseño, colores y textos.
· Icono (el anillo de Cuentas Claras), icono de notificación y pantalla de carga, en claro y en oscuro.
· Barra de estado del color de la cabecera, sin dibujar la app debajo (Android 15).
· Android 8 como mínimo y número de versión = número de compilación (BUILD).
· Versión «release» firmada siempre con la misma llave, para poder actualizar encima sin perder los datos.
"""
import glob
import json
import math
import os
import re
import shutil

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(AQUI, 'android', 'app')
MAIN = os.path.join(APP, 'src', 'main')
RES = os.path.join(MAIN, 'res')
with open(os.path.join(AQUI, 'capacitor.config.json'), encoding='utf-8') as f:
    APP_ID = json.load(f)['appId']
BUILD = int(os.environ.get('BUILD') or 1)

# Colores de css/styles.css (--head y --bg) e icons/icon.svg
VERDE, VERDE_OSCURO = '#FF0F766E', '#FF0C3B37'
FONDO, FONDO_OSCURO = '#FFF2F5F4', '#FF0B1110'
ARCOS = (('#FF5EEAD4', 0, 320), ('#FFFBBF24', 330, 200), ('#FFFB7185', 540, 154))  # color, inicio y largo (icon-maskable.svg)
CIRCUNFERENCIA = 2 * math.pi * 112


def leer(ruta):
    with open(ruta, encoding='utf-8') as f:
        return f.read()


def escribir(ruta, texto):
    os.makedirs(os.path.dirname(ruta), exist_ok=True)
    with open(ruta, 'w', encoding='utf-8') as f:
        f.write(texto)


def cambiar(ruta, patron, nuevo, obligatorio=True):
    texto = leer(ruta)
    texto2, n = re.subn(patron, nuevo, texto, count=1)
    if obligatorio and n == 0:
        raise SystemExit(f'{ruta}: no se encontró {patron!r}')
    escribir(ruta, texto2)


# ---------------- Código nativo (actualizaciones) ----------------

paquete = os.path.join(MAIN, 'java', *APP_ID.split('.'))
os.makedirs(paquete, exist_ok=True)
for java in glob.glob(os.path.join(AQUI, 'nativo', '*.java')):
    shutil.copy2(java, paquete)  # MainActivity.java sustituye a la de la plantilla

# Huella de la parte nativa (la calcula apk.yml): la app web descargada solo se usa si coincide
NATIVO = os.environ.get('NATIVO') or 'local'
REPO = os.environ.get('REPO') or 'ulisesfna/cuentas-claras'
escribir(os.path.join(paquete, 'Version.java'), f'''package {APP_ID};

/** Generado al compilar (parchear.py) */
final class Version {{
    static final String NATIVO = {json.dumps(NATIVO)};
    static final String REPO = {json.dumps(REPO)};
}}
''')

# ---------------- Manifiesto ----------------

manifiesto = os.path.join(MAIN, 'AndroidManifest.xml')
permisos = '''    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
    <uses-permission android:name="android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION" />
</manifest>'''
receptor = f'''        <receiver android:name="{APP_ID}.ActualizarReceiver" android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
        <receiver android:name="{APP_ID}.BalanceWidget" android:exported="true" android:label="@string/widget_nombre">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_balance_info" />
        </receiver>
    </application>'''
cambiar(manifiesto, r'</application>', receptor)
cambiar(manifiesto, r'</manifest>\s*$', permisos)

# ---------------- Icono de la app (adaptable): el anillo de colores ----------------
# Lienzo de 108 dp; el anillo cabe en la zona segura (círculo de 66 dp en el centro).
# Mismas proporciones que icons/icon-maskable.svg (512 px → 108 dp).

ESCALA = 108 / 512
RADIO, GROSOR = 112 * ESCALA, 50 * ESCALA


def punto(grados):
    a = math.radians(grados)  # desde arriba, en el sentido de las agujas del reloj
    return f'{54 + RADIO * math.sin(a):.2f},{54 - RADIO * math.cos(a):.2f}'


def arco(inicio, largo):
    a, b = inicio / CIRCUNFERENCIA * 360, (inicio + largo) / CIRCUNFERENCIA * 360
    grande = 1 if b - a > 180 else 0
    return f'M{punto(a)}A{RADIO:.2f},{RADIO:.2f} 0 {grande} 1 {punto(b)}'


anillo = '\n'.join(
    f'    <path android:strokeColor="{c}" android:strokeWidth="{GROSOR:.2f}" android:pathData="{arco(i, l)}" />'
    for c, i, l in ARCOS)

CABECERA = '''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">'''

escribir(os.path.join(RES, 'drawable', 'ic_cuentas_fondo.xml'),
         f'{CABECERA}\n    <path android:fillColor="{VERDE}" android:pathData="M0,0h108v108h-108z" />\n</vector>\n')
escribir(os.path.join(RES, 'drawable', 'ic_cuentas_frente.xml'), f'{CABECERA}\n{anillo}\n</vector>\n')
# Icono completo con esquinas redondeadas (para la pantalla de carga)
escribir(os.path.join(RES, 'drawable', 'ic_cuentas_entero.xml'), f'''{CABECERA}
    <path android:fillColor="{VERDE}" android:pathData="M24,0h60a24,24 0 0 1 24,24v60a24,24 0 0 1 -24,24h-60a24,24 0 0 1 -24,-24v-60a24,24 0 0 1 24,-24z" />
{anillo}
</vector>
''')
adaptable = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_cuentas_fondo" />
    <foreground android:drawable="@drawable/ic_cuentas_frente" />
    <monochrome android:drawable="@drawable/ic_cuentas_frente" />
</adaptive-icon>
'''
for nombre in ('ic_launcher.xml', 'ic_launcher_round.xml'):
    escribir(os.path.join(RES, 'mipmap-anydpi-v26', nombre), adaptable)

# Icono de la barra de notificaciones («app actualizada»): el anillo en blanco (Android solo usa la silueta)
escribir(os.path.join(RES, 'drawable', 'ic_stat_cuentas.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:strokeColor="#FFFFFFFF" android:strokeWidth="3.2" android:pathData="M12,5.5A6.5,6.5 0 1 1 5.5,12" />
    <path android:strokeColor="#FFFFFFFF" android:strokeWidth="3.2" android:pathData="M5.6,10.6A6.5,6.5 0 0 1 10.6,5.6" />
</vector>
''')

# ---------------- Widget de la pantalla de inicio (4×1): balance del mes con − y + ----------------
# Ver nativo/BalanceWidget.java. Colores de css/styles.css (--surface, --text, --muted, --income,
# --expense) en claro y oscuro; los botones llevan siempre el tono fuerte para que el − y el + blancos
# se lean bien.

for carpeta, (fondo, texto, suave, ingreso, gasto) in (
        ('values', ('#FFFFFFFF', '#FF13201C', '#FF5B6A65', '#FF13865A', '#FFD33A40')),
        ('values-night', ('#FF141C1A', '#FFE6EEEB', '#FF93A39E', '#FF3CCF8E', '#FFFF6B70'))):
    escribir(os.path.join(RES, carpeta, 'widget_colores.xml'), f'''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="widget_fondo">{fondo}</color>
    <color name="widget_texto">{texto}</color>
    <color name="widget_suave">{suave}</color>
    <color name="widget_ingreso">{ingreso}</color>
    <color name="widget_gasto">{gasto}</color>
    <color name="widget_boton_ingreso">#FF13865A</color>
    <color name="widget_boton_gasto">#FFD33A40</color>
</resources>
''')
escribir(os.path.join(RES, 'values', 'widget_textos.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="widget_nombre">Balance del mes</string>
    <string name="widget_descripcion">El balance del mes y botones para apuntar un gasto o un ingreso</string>
    <string name="widget_gasto">Añadir gasto</string>
    <string name="widget_ingreso">Añadir ingreso</string>
</resources>
''')
escribir(os.path.join(RES, 'drawable', 'widget_fondo.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="@color/widget_fondo" />
    <corners android:radius="24dp" />
</shape>
''')
for nombre, color, trazo in (('menos', 'widget_boton_gasto', 'M6,12h12'), ('mas', 'widget_boton_ingreso', 'M6,12h12M12,6v12')):
    # Círculo de color con el signo en blanco
    escribir(os.path.join(RES, 'drawable', f'widget_{nombre}.xml'), f'''<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="oval"><solid android:color="@color/{color}" /></shape>
    </item>
    <item android:drawable="@drawable/widget_signo_{nombre}" android:gravity="center" android:width="24dp" android:height="24dp" />
</layer-list>
''')
    escribir(os.path.join(RES, 'drawable', f'widget_signo_{nombre}.xml'), f'''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:strokeColor="#FFFFFFFF" android:strokeWidth="2.6" android:strokeLineCap="round" android:pathData="{trazo}" />
</vector>
''')
importe = '''        <TextView
            android:id="@+id/{id}"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:text="—"
            android:textColor="@color/{color}"
            android:textSize="20sp"
            android:textStyle="bold"
            android:maxLines="1"
            android:ellipsize="end"
            android:visibility="{vis}" />'''
importes = '\n'.join(importe.format(id=i, color=c, vis=v) for i, c, v in (
    ('widget_importe', 'widget_texto', 'visible'),  # balance 0 (o oculto)
    ('widget_importe_mas', 'widget_ingreso', 'gone'),
    ('widget_importe_menos', 'widget_gasto', 'gone')))
escribir(os.path.join(RES, 'layout', 'widget_balance.xml'), f'''<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@drawable/widget_fondo"
    android:gravity="center_vertical"
    android:orientation="horizontal"
    android:paddingStart="8dp"
    android:paddingEnd="8dp">

    <ImageView
        android:id="@+id/widget_menos"
        android:layout_width="44dp"
        android:layout_height="44dp"
        android:contentDescription="@string/widget_gasto"
        android:src="@drawable/widget_menos" />

    <LinearLayout
        android:id="@+id/widget_centro"
        android:layout_width="0dp"
        android:layout_height="match_parent"
        android:layout_weight="1"
        android:gravity="center"
        android:orientation="vertical"
        android:paddingStart="8dp"
        android:paddingEnd="8dp">

        <TextView
            android:id="@+id/widget_titulo"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:text="@string/widget_nombre"
            android:textColor="@color/widget_suave"
            android:textSize="12sp"
            android:maxLines="1"
            android:ellipsize="end" />
{importes}
    </LinearLayout>

    <ImageView
        android:id="@+id/widget_mas"
        android:layout_width="44dp"
        android:layout_height="44dp"
        android:contentDescription="@string/widget_ingreso"
        android:src="@drawable/widget_mas" />
</LinearLayout>
''')
# 4×1 celdas; se puede estirar a lo ancho. Se repinta cada 3 horas para pasar solo al mes nuevo.
escribir(os.path.join(RES, 'xml', 'widget_balance_info.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="250dp"
    android:minHeight="40dp"
    android:minResizeWidth="180dp"
    android:minResizeHeight="40dp"
    android:targetCellWidth="4"
    android:targetCellHeight="1"
    android:resizeMode="horizontal"
    android:updatePeriodMillis="10800000"
    android:initialLayout="@layout/widget_balance"
    android:previewLayout="@layout/widget_balance"
    android:previewImage="@drawable/ic_cuentas_entero"
    android:description="@string/widget_descripcion"
    android:widgetCategory="home_screen" />
''')

# ---------------- Pantalla de carga: fondo de la app con el icono en el centro ----------------

for png in glob.glob(os.path.join(RES, 'drawable*', 'splash.png')):
    os.remove(png)
for carpeta, fondo in (('drawable', FONDO), ('drawable-night', FONDO_OSCURO)):
    escribir(os.path.join(RES, carpeta, 'splash.xml'), f'''<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item><color android:color="{fondo}" /></item>
    <item android:drawable="@drawable/ic_cuentas_entero" android:gravity="center" android:width="128dp" android:height="128dp" />
</layer-list>
''')

# ---------------- Tema: barra de estado del color de la cabecera ----------------

for carpeta, color in (('values', VERDE), ('values-night', VERDE_OSCURO)):
    escribir(os.path.join(RES, carpeta, 'cuentas_colores.xml'), f'''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="cuentas_barra">{color}</color>
</resources>
''')
estilos = os.path.join(RES, 'values', 'styles.xml')
for estilo in ('AppTheme.NoActionBar', 'AppTheme.NoActionBarLaunch'):
    cambiar(estilos, r'(<style name="' + re.escape(estilo) + r'"[^>]*>)',
            r'\1\n        <item name="android:windowOptOutEdgeToEdgeEnforcement">true</item>'
            r'\n        <item name="android:statusBarColor">@color/cuentas_barra</item>')

# ---------------- Versión y Android mínimo ----------------

cambiar(os.path.join(AQUI, 'android', 'variables.gradle'), r'minSdkVersion\s*=\s*\d+', 'minSdkVersion = 26')
gradle = os.path.join(APP, 'build.gradle')
cambiar(gradle, r'versionCode\s+\d+', f'versionCode {BUILD}')
cambiar(gradle, r'versionName\s+"[^"]*"', f'versionName "1.{BUILD}"')

# Firma: siempre con la misma llave (si cambia, Android no deja actualizar encima).
# Se compila la versión «release» (la de pruebas, «debug», despierta más sospechas en Play Protect),
# firmada con la misma llave que las anteriores, así que se instala encima sin perder nada.
llave = os.environ.get('KEYSTORE_FILE')
if llave:
    datos = f'''storeFile file({json.dumps(llave)})
            storePassword "android"
            keyAlias "androiddebugkey"
            keyPassword "android"'''
    cambiar(gradle, r'release\s*\{', 'release {\n            signingConfig signingConfigs.release')
    firma = f'''android {{
    signingConfigs {{
        debug {{
            {datos}
        }}
        release {{
            {datos}
        }}
    }}
    lint {{
        checkReleaseBuilds false
        abortOnError false
    }}'''
    cambiar(gradle, r'android\s*\{', firma.replace('\\', '\\\\'))

print('Proyecto Android adaptado (versión', BUILD, ')')
