const extensionFrame = /^(?:chrome-extension:\/\/eppiocemhmnlbhjplcgkofciiegomcon|app:\/\/)\/executors\/200\.js$/;

// Sentry normalizes chrome-extension:// origins to app:/// in Next.js.
export function isKnownExtensionError(message?: string, file?: string) {
    return message === "Cannot read properties of undefined (reading 'M_ID')" &&
        !!file && extensionFrame.test(file);
}
