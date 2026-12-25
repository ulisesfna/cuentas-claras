package io.github.ulisesfna.cuentasclaras;

import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Puente entre la app (JavaScript) y el widget del balance. En JS: Capacitor.registerPlugin('Widget')
 * · actualizar({ actual, siguiente }): guarda lo que muestra el widget y lo repinta.
 * · consumirAccion(): botón del widget con el que se abrió la app ('gasto', 'ingreso' o null).
 * · evento «accion»: se ha tocado un botón del widget con la app ya abierta.
 */
@CapacitorPlugin(name = "Widget")
public class WidgetPlugin extends Plugin {

    private static volatile WidgetPlugin abierto;
    private static volatile String pendiente;

    @Override
    public void load() {
        abierto = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (abierto == this) abierto = null;
    }

    /** La actividad se ha abierto (o traído delante) con este Intent: ¿viene de un botón del widget? */
    static void recibir(Intent intent) {
        String accion = intent == null ? null : intent.getStringExtra(BalanceWidget.EXTRA);
        if (accion == null) return;
        intent.removeExtra(BalanceWidget.EXTRA);
        WidgetPlugin p = abierto;
        if (p != null && p.hasListeners("accion")) {
            try {
                p.notifyListeners("accion", new JSObject().put("accion", accion));
                return;
            } catch (RuntimeException ignored) {}
        }
        pendiente = accion; // la app aún está cargando: la recoge con consumirAccion()
    }

    @PluginMethod
    public void consumirAccion(PluginCall call) {
        String a = pendiente;
        pendiente = null;
        JSObject r = new JSObject();
        r.put("accion", a);
        call.resolve(r);
    }

    @PluginMethod
    public void actualizar(PluginCall call) {
        getContext().getSharedPreferences(BalanceWidget.PREFS, Context.MODE_PRIVATE)
            .edit().putString("datos", call.getData().toString()).apply();
        BalanceWidget.pintarTodos(getContext());
        call.resolve();
    }
}
