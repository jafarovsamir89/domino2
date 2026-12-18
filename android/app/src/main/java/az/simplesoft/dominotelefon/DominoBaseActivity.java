package az.simplesoft.dominotelefon;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

/** System navigation shared by the Play and offline Studio builds. */
public abstract class DominoBaseActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleSystemBack();
            }
        });
    }

    private void handleSystemBack() {
        // Normally the IME gets first refusal. Handle devices that dispatch here
        // first without blurring the WebView field or discarding text.
        View decor = getWindow().getDecorView();
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(decor);
        if (insets != null && insets.isVisible(WindowInsetsCompat.Type.ime())) {
            new WindowInsetsControllerCompat(getWindow(), decor).hide(WindowInsetsCompat.Type.ime());
            return;
        }

        // Consume Back even while loading and at the web root. The actual Home
        // and Recents gestures remain available to leave the app normally.
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('domino-android-back'));", null);
        }
    }
}
