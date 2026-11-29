// Loaded on idle by instrumentation-client.ts. Named imports (instead of the
// whole @sentry/nextjs namespace) let the bundler drop the SDK features this
// site does not use, such as session replay and the feedback widget.
import {captureException as captureSentryException, captureRouterTransitionStart, init} from "@sentry/nextjs";
import {sentryPageUrl} from "./sentry.client.bridge";
import {isKnownExtensionError} from "./sentry.client.extension-error";

export {captureRouterTransitionStart};

export function captureException(error: unknown, capturedPageUrl?: string) {
    return captureSentryException(error, capturedPageUrl ? {data: {capturedPageUrl}} : undefined);
}

let initialised = false;

function browserSessionId() {
    const id = globalThis.crypto?.randomUUID?.();
    if (!id) return undefined;
    const key = "pacestats:sentry-session";
    try {
        const existing = sessionStorage.getItem(key);
        if (existing && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(existing)) return existing;
        sessionStorage.setItem(key, id);
    } catch {
        // Storage can be blocked. This ID then lasts for the current document.
    }
    return id;
}

// Safe to call from several places; only the first call configures the SDK.
export const initSentry = () => {
    if (initialised) return;
    const sessionId = browserSessionId();
    init({
        dsn: "https://33c40b5996ec0ff3d0edbbf986d7e65c@o4507196383690752.ingest.us.sentry.io/4507196383887360",
        tracesSampleRate: 0.1,
        debug: false,
        enableLogs: false,
        enableMetrics: false,
        beforeSend(event, hint) {
            const exceptions = event.exception?.values;
            if (exceptions?.length === 1) {
                const error = exceptions[0];
                const frame = error.stacktrace?.frames?.at(-1);
                if (error.type === "TypeError" && isKnownExtensionError(error.value, frame?.filename)) return null;
            }
            const capturedPageUrl: unknown = hint.data?.capturedPageUrl;
            if (typeof capturedPageUrl === "string" && capturedPageUrl !== sentryPageUrl()) {
                // The client initialized on a later page. There is no original span to attach.
                event.request = {...event.request, url: capturedPageUrl};
                delete event.transaction;
                if (event.contexts) delete event.contexts.trace;
                if (event.sdkProcessingMetadata) delete event.sdkProcessingMetadata.dynamicSamplingContext;
            }
            // Public visitors have no account identity. Count affected browser sessions.
            if (sessionId && !event.user?.id) event.user = {...event.user, id: sessionId};
            return event;
        },
    });
    initialised = true;
};
