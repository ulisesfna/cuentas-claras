package io.github.ulisesfna.cuentasclaras;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONObject;

/**
 * Widget de la pantalla de inicio (4×1): el balance del mes y los botones − y +, que abren la app
 * directamente en «añadir gasto» / «añadir ingreso». Tocar el balance abre la app.
 *
 * Los datos los manda la app web cada vez que guarda (WidgetPlugin.actualizar): el período actual
 * y, ya calculado, el siguiente, para que al cambiar de mes el widget no siga mostrando el anterior
 * aunque la app no se haya abierto. Los colores (claro / oscuro) salen de los recursos.
 */
public class BalanceWidget extends AppWidgetProvider {

    static final String PREFS = "widget";
    static final String EXTRA = "accion";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        if (ids.length > 0) m.updateAppWidget(ids, vista(ctx));
    }

    /** Vuelve a pintar todos los widgets puestos en la pantalla de inicio. */
    static void pintarTodos(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, BalanceWidget.class));
        if (ids.length > 0) m.updateAppWidget(ids, vista(ctx));
    }

    static RemoteViews vista(Context ctx) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_balance);
        String titulo = ctx.getString(R.string.widget_nombre);
        String importe = "—";
        int signo = 0;
        try {
            JSONObject d = new JSONObject(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("datos", "{}"));
            JSONObject p = d.optJSONObject("actual");
            JSONObject sig = d.optJSONObject("siguiente");
            String hoy = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            // Ya ha empezado el período siguiente y la app aún no se ha abierto
            if (sig != null && hoy.compareTo(sig.optString("desde", "9999")) >= 0) p = sig;
            if (p != null) {
                titulo = p.optString("titulo", titulo);
                importe = p.optString("importe", importe);
                signo = p.optInt("signo", 0);
            }
        } catch (Exception ignored) {
            // Sin datos todavía: el widget se ve con «—» hasta que se abra la app
        }
        v.setTextViewText(R.id.widget_titulo, titulo);
        // Un texto por color (claro / oscuro los resuelve Android): se muestra solo el que toca
        int[] ids = {R.id.widget_importe, R.id.widget_importe_mas, R.id.widget_importe_menos};
        int visible = signo > 0 ? 1 : signo < 0 ? 2 : 0;
        for (int i = 0; i < ids.length; i++) {
            v.setTextViewText(ids[i], importe);
            v.setViewVisibility(ids[i], i == visible ? View.VISIBLE : View.GONE);
        }
        v.setOnClickPendingIntent(R.id.widget_menos, abrir(ctx, "gasto", 1));
        v.setOnClickPendingIntent(R.id.widget_mas, abrir(ctx, "ingreso", 2));
        v.setOnClickPendingIntent(R.id.widget_centro, abrir(ctx, null, 3));
        return v;
    }

    private static PendingIntent abrir(Context ctx, String accion, int codigo) {
        Intent i = new Intent(ctx, MainActivity.class);
        if (accion != null) {
            i.setAction(ctx.getPackageName() + ".WIDGET_" + accion);
            i.putExtra(EXTRA, accion);
        } else {
            i.setAction(Intent.ACTION_MAIN);
            i.addCategory(Intent.CATEGORY_LAUNCHER);
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, codigo, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
