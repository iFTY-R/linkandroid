export default {
    'authorize.question': 'Allow USB debugging?',
    'authorize.allowAlways': '□ Always allow from this computer',
    'authorize.deny': 'Cancel',
    'authorize.allow': 'Allow',
    'authorize.caption': 'Example phone prompt. Tap Allow on the phone, then check again here. If you declined, reconnect the cable or toggle USB debugging in Developer options.',
    'authorize.mirror': 'Authorize to mirror',
    'authorize.retryMirror': 'Refresh and mirror',
    'authorize.changed': 'The original connection changed. Close this window and start mirroring from the current device card.',
    'device.connectionState.permission': 'Computer access denied',
    'device.connectionState.resource': 'Missing connection files',
    'device.connectionState.service': 'Background service error',
    'device.connectionState.port': 'Local port conflict',
    'hostIssue.permission': 'Check read and execute access to the installation folder, ADB and the USB device for your computer account. Correct permissions and check again.',
    'hostIssue.resource': 'A required file is missing or empty. Check the path below, reinstall the complete package and run diagnostics again.',
    'hostIssue.port': 'A local service port is in use. Check the listener, close the conflicting utility and run diagnostics again.',
    'hostIssue.service': 'A background service failed. Note the error details and rerun diagnostics. If it persists, restart the app and review the logs.',
    'hostIssue.unavailable': 'The local service is unreachable. Check service status, loopback access and firewall logs, then retry.',
    'hostIssue.firewall': 'System policy or a firewall may be blocking local connections. Check the app’s loopback rules and retry.',
    'hostIssue.external': 'Another application listens on port 5037. If connection fails, check its path, close the conflicting emulator or phone utility and retry.',
    'hostIssue.unknownOwner': 'The executable path is unavailable. Check the listener by PID in your system process manager.',
    'hostIssue.repair': 'Fix permissions',
    'hostIssue.verify': 'Recheck permissions',
    'device.diagnoseItem.service': 'Local mirroring service',
    'videoHelp.service': 'Background service failed to start',
    'videoHelp.serviceSteps': 'Check the ADB and mirroring file paths. For permission errors, verify read and execute access. For conflicts, identify the listener. For timeouts, check loopback and firewall rules. For internal errors, save the logs, restart the app and retry.',
    'device.help.permission': 'Check read and execute access to the installation folder, ADB and the USB device for your computer account. Correct permissions and check again.',
    'device.help.resource': 'A required file is missing or empty. Check the path below, reinstall the complete package and run diagnostics again.',
    'device.help.port': 'A local service port is in use. Check the listener, close the conflicting utility and run diagnostics again.',
    'device.help.service': 'A background service failed. Note the error details and rerun diagnostics. If it persists, restart the app and review the logs.',
    'videoHelp.connection':
        'Device connection lost. Unlock the phone and check debugging authorization, the USB cable or the wireless connection port. Mirror again once the device is online.',
    'videoHelp.encoder':
        'Phone video encoding failed. Under Settings → Basic → Connection, select this device and switch the preferred encoder to Automatic or another available encoder. Restart mirroring. Custom codec and encoder options take precedence.',
    'videoHelp.virtual':
        'App display encoding failed. Reduce the virtual display size, check custom encoder options and start app mirroring again. The preferred encoder applies only to the main screen.',
    'videoHelp.playback':
        'Playback failed on this computer. Under Settings → Basic → Connection, turn off hardware decoding if available, check custom decoder options and restart mirroring.',
    'videoHelp.recordEncoder':
        'Recording encoder failed. Stop other mirroring or recording sessions using the phone encoder, unlock the phone and record again. Recording uses separate encoder settings.',
    'videoHelp.start':
        'Recording could not start. Check device authorization and available temporary storage on the computer, then record again.',
    'videoHelp.record': 'Recording interrupted. Check the connection and available storage, then record again.',
    'videoHelp.pull': 'Recording download failed. Reconnect the same phone, keep the recording and retry the download.',
    'videoHelp.convert':
        'Recording conversion failed. Check disk space and the converter. Keep the source and retry conversion.',
    'videoHelp.export': 'Recording export failed. Save again to a writable folder with enough free space.',
    'videoHelp.symptoms': 'Troubleshoot mirroring',
    'videoHelp.missing': 'No picture after reconnecting',
    'videoHelp.black': 'Black screen while connected',
    'videoHelp.lag': 'Choppy video',
    'videoHelp.missingSteps':
        'Wake and unlock the phone. If offline or unauthorized, reconnect first. For the main screen, reduce the long edge to 1280 px. Refresh encoders for the correct phone and try Automatic or another encoder.',
    'videoHelp.blackSteps':
        'Wake the phone and return to its home screen to see if only one app is black. If the whole screen is black, try disabling hardware decoding, then reduce the current connection rate below 16 Mbps, for example to 8M.',
    'videoHelp.lagSteps':
        'Try a USB 3 cable and port or 5 GHz Wi-Fi. Shrink the mirroring window, then try a lower bitrate for the current connection or set the frame rate limit to 30 fps.',
    'videoHelp.retry':
        'Change one setting at a time. Stop mirroring and start it again to compare. Device settings and custom options may override global values.',
    'videoHelp.settings': 'Open connection settings',
}
