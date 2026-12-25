package io.github.ulisesfna.cuentasclaras;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Versión de la web que se va a usar (la descargada, si hay una lista), antes de que Capacitor la cargue
        try {
            Actualizar.alArrancar(this);
        } catch (Exception ignored) {
            // Ante cualquier problema, la web que trae el APK
        }
        // Abierta desde un botón del widget (no al recrearse ni al volver desde «Recientes»)
        Intent intent = getIntent();
        if (savedInstanceState == null && intent != null
                && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
            WidgetPlugin.recibir(intent);
        }
        // Los plugins propios se registran antes de crear la app
        registerPlugin(ActualizarPlugin.class);
        registerPlugin(WidgetPlugin.class);
        super.onCreate(savedInstanceState);
    }

    /** La app ya estaba abierta y se ha tocado un botón del widget */
    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        WidgetPlugin.recibir(intent);
    }
}
