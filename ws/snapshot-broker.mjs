function snapshotFrame(data, sequence) {
    return JSON.stringify({type: 'snapshot', version: 1, sequence, data});
}

function messageFor(group, viewer) {
    const snapshot = group.snapshot;
    if (!snapshot) return null;
    let message = snapshot.messages.get(viewer.decimals);
    if (message === undefined) {
        // formatDecimals truncates, so the millisecond string contains exactly
        // the digits needed by every lower-precision view.
        const [clock, fraction] = snapshot.data.avg.split('.');
        const avg = viewer.decimals ? `${clock}.${fraction.slice(0, viewer.decimals)}` : clock;
        message = snapshotFrame({...snapshot.data, avg}, group.sequence);
        snapshot.messages.set(viewer.decimals, message);
    }
    return message;
}

const MAX_REVISION_PLAYERS = 128;

function validQuietState(state, includesNph) {
    if (!state || typeof state.epoch !== 'string' || typeof state.revision !== 'string') return false;
    const epochs = state.epoch.split(':');
    const revisions = state.revision.split(':');
    const tokenCount = includesNph ? 2 : 1;
    return epochs.length === tokenCount && epochs.every(token => token.length === 36)
        && revisions.length === tokenCount && revisions.every(token => token === '0' || token.length === 36)
        && (state.expiresAt === null || (Number.isSafeInteger(state.expiresAt) && state.expiresAt > 0));
}

/** One bounded, shared snapshot job per active overlay parameter set. */
export class SnapshotBroker {
    constructor({fetchSnapshot, fetchQuietRevisions, send, maxGroups = 512, maxClientsPerGroup = 100,
        maxBytes = 32 * 1024, concurrency = 2, refreshMs = 30_000,
        retryMs = 5_000, now = () => Date.now(), schedule = setTimeout,
        cancel = clearTimeout, onError = () => {}}) {
        this.fetchSnapshot = fetchSnapshot;
        this.fetchQuietRevisions = fetchQuietRevisions;
        this.send = send;
        this.maxGroups = maxGroups;
        this.maxClientsPerGroup = maxClientsPerGroup;
        this.maxBytes = maxBytes;
        this.concurrency = concurrency;
        this.refreshMs = refreshMs;
        this.retryMs = retryMs;
        this.now = now;
        this.schedule = schedule;
        this.cancel = cancel;
        this.onError = onError;
        this.groups = new Map();
        this.byClient = new Map();
        this.byUuid = new Map();
        this.pending = new Set();
        this.active = 0;
        this.notifications = 0;
        this.timer = null;
        this.quietProbeAt = null;
        this.quietProbeController = null;
        this.closed = false;
    }

    add(client, subscription) {
        if (this.closed || this.byClient.has(client)) return false;
        let group = this.groups.get(subscription.key);
        if (!group) {
            if (this.groups.size >= this.maxGroups) return false;
            // Session nethers already use a one-minute public polling interval.
            // UUID notifications still read immediately between these safety polls.
            const refreshMs = subscription.params.get('kind') === 'nethers' ? this.refreshMs * 2 : this.refreshMs;
            group = {subscription, clients: new Map(), uuids: [], running: false,
                dirty: false, revision: 0, sequence: 0, controller: null,
                snapshot: null, quiet: null, messageAt: -1, deliveredAt: -1, readAt: -1, failed: false, nextAt: null, refreshMs};
            this.groups.set(subscription.key, group);
        }
        const minimumAt = Math.min(subscription.since ?? 0, this.now());
        const viewer = {minimumAt, decimals: subscription.decimals ?? null};
        if (group.clients.size >= this.maxClientsPerGroup) {
            // Sharing a read keeps the previous capacity of each display variant.
            let matching = 0;
            for (const member of group.clients.values()) if (member.decimals === viewer.decimals) matching++;
            if (matching >= this.maxClientsPerGroup) return false;
        }
        group.clients.set(client, viewer);
        this.byClient.set(client, group);
        const message = group.messageAt >= minimumAt ? messageFor(group, viewer) : null;
        if (message !== null) this.send(client, message);
        if (group.failed) this.send(client, this.errorMessage);
        // In-flight joins share that result. A healthy, already loaded group
        // supplies its latest message without another API/SQL request, unless
        // this browser already rendered a newer server-side seed.
        if (message === null && (!group.running || group.readAt < minimumAt)) this.request(group);
        else if (!group.running && !this.pending.has(group)
            && group.nextAt !== null && group.nextAt <= this.now()) this.request(group);
        return true;
    }

    get errorMessage() {
        return '{"type":"snapshot-error","version":1}';
    }

    remove(client) {
        const group = this.byClient.get(client);
        if (!group) return;
        this.byClient.delete(client);
        group.clients.delete(client);
        if (group.clients.size) return;
        this.groups.delete(group.subscription.key);
        this.pending.delete(group);
        this.unindex(group);
        group.revision++;
        group.controller?.abort();
        group.snapshot = null;
        this.arm();
    }

    unindex(group) {
        for (const uuid of group.uuids) {
            const groups = this.byUuid.get(uuid);
            groups?.delete(group);
            if (groups?.size === 0) this.byUuid.delete(uuid);
        }
        group.uuids = [];
    }

    index(group, uuids) {
        this.unindex(group);
        group.uuids = [...new Set(uuids)];
        for (const uuid of group.uuids) {
            let groups = this.byUuid.get(uuid);
            if (!groups) this.byUuid.set(uuid, groups = new Set());
            groups.add(group);
        }
    }

    notify(uuid, message = 'refresh') {
        // Initial jobs have not resolved their names to UUIDs yet. An event
        // during that read requires one conservative read after registration.
        this.notifications++;
        const groups = this.byUuid.get(uuid);
        if (!groups) return;
        for (const group of groups) {
            if (message === 'reloadPage') {
                group.revision++;
                group.dirty = false;
                group.snapshot = null;
                group.quiet = null;
                group.failed = false;
                group.nextAt = this.now() + group.refreshMs;
                this.pending.delete(group);
                group.controller?.abort();
                for (const client of group.clients.keys()) this.send(client, 'reloadPage');
            } else this.request(group, false);
        }
        this.drain();
    }

    request(group, drain = true) {
        if (!this.isCurrent(group)) return;
        if (group.running) { group.dirty = true; return; }
        if (group.failed && group.nextAt !== null && group.nextAt > this.now()) return;
        group.nextAt = null;
        this.pending.add(group);
        if (drain) this.drain();
    }

    isCurrent(group) {
        return !this.closed && this.groups.get(group.subscription.key) === group && group.clients.size > 0;
    }

    drain() {
        while (!this.closed && this.active < this.concurrency && this.pending.size) {
            const group = this.pending.values().next().value;
            this.pending.delete(group);
            if (!this.isCurrent(group)) continue;
            void this.run(group);
        }
        this.arm();
    }

    async run(group) {
        this.active++;
        group.running = true;
        group.dirty = false;
        const revision = group.revision;
        const initial = group.uuids.length === 0;
        const notifications = this.notifications;
        const readAt = this.now();
        group.readAt = readAt;
        let subscription = group.subscription;
        const isNether = typeof subscription.decimals === 'number';
        if (isNether) {
            const params = new URLSearchParams(subscription.params);
            params.set('dp', '3');
            subscription = {...subscription, params};
        }
        const controller = new AbortController();
        group.controller = controller;
        try {
            const snapshot = await this.fetchSnapshot(subscription, controller.signal);
            if (!this.isCurrent(group) || revision !== group.revision) return;
            if (!snapshot || !Array.isArray(snapshot.uuids) || snapshot.uuids.length < 1
                || snapshot.uuids.length > 20 || snapshot.uuids.some(uuid => typeof uuid !== 'string'
                    || !/^[A-Za-z0-9_-]{1,64}$/.test(uuid))
                || !snapshot.data || typeof snapshot.data !== 'object' || Array.isArray(snapshot.data)
                || snapshot.data.error) throw new Error('Invalid overlay snapshot');
            if (isNether && (typeof snapshot.data.avg !== 'string'
                || !/^\d+:\d{2}\.\d{3}$/.test(snapshot.data.avg))) {
                throw new Error('Invalid nether snapshot');
            }
            const message = snapshotFrame(snapshot.data, ++group.sequence);
            if (Buffer.byteLength(message) > this.maxBytes) throw new Error('Overlay snapshot exceeds limit');
            this.index(group, snapshot.uuids);
            group.snapshot = {data: isNether ? snapshot.data : null,
                messages: new Map([[isNether ? 3 : null, message]])};
            group.messageAt = readAt;
            group.failed = false;
            const checkedAt = this.now();
            group.deliveredAt = checkedAt;
            const includesNph = subscription.params.get('nph') === 'true';
            const quiet = this.fetchQuietRevisions && isNether && snapshot.uuids.length === 1
                && validQuietState(snapshot.quiet, includesNph) ? snapshot.quiet : null;
            // A read can return rows from just before expiry. Allow one
            // retry at the following second for the provider clock to catch up.
            const expiresAt = quiet?.expiresAt;
            const retryAt = expiresAt != null && expiresAt <= checkedAt ? expiresAt + 1_000 : null;
            group.quiet = retryAt === null ? quiet : null;
            if (group.quiet) {
                group.nextAt = group.quiet.expiresAt;
            } else if (retryAt !== null && checkedAt < retryAt) {
                group.nextAt = retryAt;
            } else group.nextAt = checkedAt + group.refreshMs;
            for (const [client, viewer] of group.clients) {
                const ready = readAt >= viewer.minimumAt ? messageFor(group, viewer) : null;
                if (ready === null) group.dirty = true;
                else this.send(client, ready);
            }
            if (initial && notifications !== this.notifications) group.dirty = true;
        } catch (error) {
            if (this.isCurrent(group) && revision === group.revision) {
                group.quiet = null;
                // Keep the last successful value visible. One transition
                // signal enables browser fallback without a retry stampede.
                if (!group.failed) {
                    group.failed = true;
                    for (const client of group.clients.keys()) this.send(client, this.errorMessage);
                    this.onError(error);
                }
                group.nextAt = this.now() + this.retryMs;
                group.dirty = false;
            }
        } finally {
            this.active--;
            group.running = false;
            group.controller = null;
            // A refresh following a reload belongs to the new revision, even
            // when the aborted older request has not settled yet.
            if (this.isCurrent(group) && group.dirty) this.request(group);
            this.drain();
        }
    }

    keepQuietStreamAlive(group, now) {
        // The browser starts HTTP fallback after 90 seconds without a frame.
        // Send retained data on a successful probe before that can happen.
        if (now - group.deliveredAt < group.refreshMs - this.refreshMs / 2) return;
        group.deliveredAt = now;
        group.snapshot.messages.clear();
        group.sequence++;
        for (const [client, viewer] of group.clients) this.send(client, messageFor(group, viewer));
    }

    async probeQuietGroups() {
        const startedAt = this.now();
        const controller = new AbortController();
        this.quietProbeController = controller;
        const checks = new Map();
        for (const group of this.groups.values()) {
            if (!group.quiet || group.running || this.pending.has(group)) continue;
            const player = {name: group.subscription.params.get('name'), uuid: group.uuids[0]};
            if (group.subscription.params.get('nph') === 'true') player.includeNph = true;
            const key = JSON.stringify(player);
            let check = checks.get(key);
            if (!check) checks.set(key, check = {player, groups: []});
            check.groups.push({group, quiet: group.quiet});
        }
        const entries = [...checks.values()];
        try {
            for (let offset = 0; offset < entries.length && !this.closed; offset += MAX_REVISION_PLAYERS) {
                const batch = entries.slice(offset, offset + MAX_REVISION_PLAYERS);
                let result;
                try {
                    result = await this.fetchQuietRevisions(batch.map(check => check.player), controller.signal);
                } catch {
                    // A failed probe falls back to the same full read used for
                    // groups without revision information.
                }
                const revisions = Array.isArray(result?.revisions) && result.revisions.length === batch.length
                    ? result.revisions : [];
                const now = this.now();
                for (const [index, check] of batch.entries()) {
                    const epoch = check.player.includeNph ? result?.nphEpoch : result?.epoch;
                    for (const {group, quiet} of check.groups) {
                        if (!this.isCurrent(group) || group.quiet !== quiet || group.running || this.pending.has(group)) continue;
                        if (epoch === quiet.epoch && revisions[index] === quiet.revision
                            && (quiet.expiresAt === null || now < quiet.expiresAt) && now >= group.messageAt) {
                            this.keepQuietStreamAlive(group, now);
                            continue;
                        }
                        group.quiet = null;
                        this.request(group, false);
                    }
                }
                this.drain();
            }
        } finally {
            this.quietProbeController = null;
            this.quietProbeAt = startedAt + this.refreshMs;
            this.arm();
        }
    }

    arm() {
        if (this.timer !== null) this.cancel(this.timer);
        this.timer = null;
        if (this.closed) return;
        let nextAt = Infinity;
        let hasQuietGroups = false;
        for (const group of this.groups.values()) {
            if (group.quiet) hasQuietGroups = true;
            if (!group.running && !this.pending.has(group) && group.nextAt !== null) {
                nextAt = Math.min(nextAt, group.nextAt);
            }
        }
        if (!hasQuietGroups) this.quietProbeAt = null;
        else if (!this.quietProbeController) {
            this.quietProbeAt ??= this.now() + this.refreshMs;
            nextAt = Math.min(nextAt, this.quietProbeAt);
        }
        if (!Number.isFinite(nextAt)) return;
        this.timer = this.schedule(() => {
            this.timer = null;
            const now = this.now();
            // The same concurrency/queue limit paces rolling-window refreshes.
            for (const group of this.groups.values()) {
                if (!group.running && group.nextAt !== null && group.nextAt <= now) {
                    group.nextAt = null;
                    this.pending.add(group);
                }
            }
            if (!this.quietProbeController && this.quietProbeAt !== null && this.quietProbeAt <= now) {
                void this.probeQuietGroups();
            }
            this.drain();
        }, Math.max(0, nextAt - this.now()));
        this.timer.unref?.();
    }

    clear() {
        this.closed = true;
        if (this.timer !== null) this.cancel(this.timer);
        this.timer = null;
        this.quietProbeController?.abort();
        for (const group of this.groups.values()) {
            group.revision++;
            group.controller?.abort();
            group.snapshot = null;
            group.clients.clear();
        }
        this.groups.clear();
        this.byClient.clear();
        this.byUuid.clear();
        this.pending.clear();
    }
}
