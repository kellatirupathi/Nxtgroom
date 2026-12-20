package in.nxtwave.facultytrack;

import android.Manifest;
import android.content.pm.PackageManager;
import android.webkit.PermissionRequest;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Answers the site's camera requests without Capacitor's shared permission
 * callback.
 *
 * Capacitor 8.5 keeps one callback for the camera, location and file-picker
 * permission dialogs. The attendance screen asks for location and the camera
 * at the same moment: Android cuts the second dialog short, Capacitor treats
 * that as granted and grants the camera request, and the user's answer to the
 * location dialog then grants it a second time. WebView throws "Either grant()
 * or deny() has been already called" and the app closes - on the first open
 * of a fresh install.
 *
 * Here every camera request is answered exactly once, from the real permission
 * state, and a dialog Android cut short is asked again when the app is back in
 * front (MainActivity.onResume calls retryPending).
 */
public class SafeChromeClient extends BridgeWebChromeClient {

    private final Bridge bridge;
    private final ActivityResultLauncher<String[]> launcher;
    private final List<PermissionRequest> pending = new ArrayList<>();
    private final Set<String> pendingPermissions = new LinkedHashSet<>();
    private boolean asking = false;

    public SafeChromeClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        this.launcher = bridge.registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            this::onPermissionResult
        );
    }

    @Override
    public void onPermissionRequest(final PermissionRequest request) {
        Set<String> needed = permissionsFor(request);
        if (hasAll(needed)) {
            request.grant(request.getResources());
            return;
        }
        pending.add(request);
        pendingPermissions.addAll(needed);
        ask();
    }

    @Override
    public void onPermissionRequestCanceled(PermissionRequest request) {
        pending.remove(request);
        super.onPermissionRequestCanceled(request);
    }

    /** Asks again for a camera dialog Android cut short. */
    public void retryPending() {
        if (!pending.isEmpty()) ask();
    }

    private void ask() {
        if (asking) return;
        asking = true;
        launcher.launch(pendingPermissions.toArray(new String[0]));
    }

    private void onPermissionResult(Map<String, Boolean> result) {
        asking = false;
        // An empty result means Android cut the dialog short because another
        // one (the location prompt) was showing. Keep the requests; they are
        // asked again when that dialog closes and the app resumes.
        if (result.isEmpty()) return;
        List<PermissionRequest> answered = new ArrayList<>(pending);
        pending.clear();
        pendingPermissions.clear();
        for (PermissionRequest request : answered) {
            if (hasAll(permissionsFor(request))) {
                request.grant(request.getResources());
            } else {
                request.deny();
            }
        }
    }

    // The same Android permissions Capacitor asks for each kind of request.
    private static Set<String> permissionsFor(PermissionRequest request) {
        List<String> resources = Arrays.asList(request.getResources());
        Set<String> needed = new LinkedHashSet<>();
        if (resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
            Collections.addAll(needed, Manifest.permission.MODIFY_AUDIO_SETTINGS, Manifest.permission.RECORD_AUDIO);
        }
        return needed;
    }

    private boolean hasAll(Set<String> permissions) {
        for (String permission : permissions) {
            if (ContextCompat.checkSelfPermission(bridge.getContext(), permission) != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        return true;
    }
}
