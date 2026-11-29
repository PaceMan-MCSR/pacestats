/** Docker-only deterministic scheduling, transport and resource-bound checks. */
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {SnapshotBroker} from '../ws/snapshot-broker.mjs';
import {SnapshotDelivery} from '../ws/snapshot-delivery.mjs';
import {createQuietRevisionFetcher, createSnapshotFetcher, parseSnapshotSubscription} from '../ws/snapshot-subscription.mjs';
assert.ok(existsSync('/.dockerenv'), 'Use local Docker');
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return {promise, resolve, reject};
};
const spec = query => parseSnapshotSubscription(new URLSearchParams(query));
const normal = spec('kind=session&name=fixture');
const output = (count = 1, uuids = ['fixture-uuid']) => ({data: {nether: {count, avg: '1:23'}}, uuids});
const netherOutput = (count = 1, avg = '1:23.456') => ({
    data: {count, avg, rnph: 0, uuid: 'fixture-uuid'}, uuids: ['fixture-uuid'],
});
const clock = () => {
    let now = 0, nextId = 0;
    const timers = new Map();
    return {timers, now: () => now,
        schedule: (fn, delay) => { const id = ++nextId; timers.set(id, {fn, at: now + delay}); return id; },
        cancel: id => timers.delete(id),
        advance: async ms => {
            now += ms;
            for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); }
            await settle();
        }};
};

assert.equal(normal.key, spec('name=fixture&kind=session&hours=024&hoursBetween=006&dp=2&font=Arial').key);
assert.equal(spec('kind=nethers&name=fixture').params.get('nph'), 'true');
assert.equal(spec('kind=nethers&name=fixture&nph=false').params.get('nph'), 'false');
assert.equal(spec('kind=nethers&name=fixture&dp=0').key, spec('kind=nethers&name=fixture&dp=3').key);
assert.notEqual(spec('kind=nethers&name=fixture&nph=false').key, spec('kind=nethers&name=fixture&nph=true').key);
assert.equal(spec('kind=session&name=fixture&hours=9999999').params.get('hours'), '239976');
assert.equal(spec('kind=combinedNethers&names= fixture , other ').params.get('names'), 'fixture,other');
assert.equal(spec('kind=session&name=fixture&since=123').key, normal.key);
assert.equal(spec('kind=session&name=fixture&since=123').params.has('since'), false);
assert.equal(spec('kind=session&name=fixture&since=123').since, 123);
assert.equal(normal.since, 0);
for (const query of ['kind=unknown&name=x', 'kind=session', 'kind=session&name=x&hours=0',
    'kind=session&name=x&hours=NaN', 'kind=combinedStats&names=x&hoursBetween=0',
    'kind=nethers&name=x&dp=4', 'kind=nethers&name=x&nph=yes', 'kind=nethers&name=x&liveOnly=1',
    `kind=combinedStats&names=${Array(21).fill('x').join(',')}`, 'kind=combinedStats&names=x&start=9007199254740992',
    ...['', '-1', '1.2', '1e3', 'NaN', '9007199254740992', '%20123'].map(since => `kind=session&name=x&since=${since}`)]) {
    assert.throws(() => spec(query), undefined, query);
}

{
    const time = clock(), reads = [], probes = [], delivered = new Map();
    const epoch = 'b930f7f8-2a27-4683-a402-57edd334469f';
    let revision = '0';
    let probeFailure = false;
    let pendingProbe;
    const broker = new SnapshotBroker({...time,
        fetchSnapshot: async subscription => {
            const expiresAt = subscription.params.get('hours') === '1' && time.now() < 45_000 ? 45_000 : null;
            reads.push(subscription.key);
            return {...netherOutput(expiresAt === null ? 0 : 1), quiet: {epoch, revision, expiresAt}};
        },
        fetchQuietRevisions: async players => {
            probes.push(players);
            if (probeFailure) throw new Error('Probe unavailable');
            if (pendingProbe) return pendingProbe.promise;
            return {epoch, revisions: players.map(() => revision)};
        },
        send: (client, message) => delivered.set(client, JSON.parse(message)),
    });
    const short = {}, long = {};
    const shortSpec = spec('kind=nethers&name=fixture&hours=1&nph=false');
    const longSpec = spec('kind=nethers&name=fixture&hours=24&nph=false');
    broker.add(short, shortSpec);
    broker.add(long, longSpec);
    await settle();
    assert.equal(reads.length, 2);
    await time.advance(30_000);
    assert.equal(reads.length, 2, 'Unchanged unique settings skip the full read');
    assert.deepEqual(probes, [[{name: 'fixture', uuid: 'fixture-uuid'}]], 'One probe per player and name across data settings');
    assert.equal(delivered.get(short).data.count, 1);
    await time.advance(15_000);
    assert.equal(reads.length, 3, 'Expiry refreshes at its own deadline');
    assert.equal(delivered.get(short).data.count, 0);
    assert.equal(delivered.get(long).sequence, 1);

    revision = 'dede6813-5337-4fe3-927f-c18ae1fd9711';
    await time.advance(15_000);
    assert.equal(reads.length, 5, 'A silent commit refreshes every affected setting on the next probe');
    probeFailure = true;
    await time.advance(30_000);
    assert.equal(reads.length, 7, 'A failed probe falls back to full reads');
    probeFailure = false;
    pendingProbe = deferred();
    await time.advance(30_000);
    broker.notify('fixture-uuid');
    await settle();
    assert.equal(reads.length, 9, 'Notifications never wait for the quiet probe');
    pendingProbe.resolve({epoch, revisions: ['0']});
    await settle();
    assert.equal(reads.length, 9, 'An older probe cannot repeat a completed notification read');
    pendingProbe = null;
    const sequence = delivered.get(long).sequence;
    await time.advance(30_000);
    await time.advance(30_000);
    assert.equal(reads.length, 9);
    assert.equal(delivered.get(long).sequence, sequence + 1, 'Quiet validation keeps the browser socket active');
    const warmViewer = {};
    broker.add(warmViewer, longSpec);
    assert.equal(reads.length, 9, 'A warmed empty snapshot is reusable by another viewer');
    assert.equal(delivered.get(warmViewer).sequence, sequence + 1);
    const seeded = {};
    broker.add(seeded, spec('kind=nethers&name=fixture&hours=24&nph=false&since=179999'));
    assert.equal(reads.length, 10, 'A heartbeat never replaces a newer SSR seed');
    broker.clear();
}

{
    const time = clock(), reads = [], probes = [], delivered = new Map();
    const epoch = 'b930f7f8-2a27-4683-a402-57edd334469f';
    const trackerEpoch = '8bb28048-38c8-4fd2-88bb-31666c7386bf';
    let nphEpoch = `${epoch}:${trackerEpoch}`;
    let trackerRevision = '0';
    let rnph = 30;
    const broker = new SnapshotBroker({...time,
        fetchSnapshot: async subscription => {
            const includeNph = subscription.params.get('nph') === 'true';
            const snapshot = netherOutput(1, '1:23.456');
            reads.push(includeNph);
            if (includeNph) {
                snapshot.data.rnph = rnph;
                snapshot.quiet = {epoch: nphEpoch, revision: `0:${trackerRevision}`,
                    expiresAt: rnph === 30 ? 45_000 : null};
            } else snapshot.quiet = {epoch, revision: '0', expiresAt: null};
            return snapshot;
        },
        fetchQuietRevisions: async players => {
            probes.push(players);
            return {epoch, nphEpoch, revisions: players.map(player => player.includeNph ? `0:${trackerRevision}` : '0')};
        },
        send: (client, message) => delivered.set(client, JSON.parse(message)),
    });
    const plain = {}, tracker = {};
    broker.add(plain, spec('kind=nethers&name=fixture&nph=false'));
    broker.add(tracker, spec('kind=nethers&name=fixture&nph=true'));
    await settle();
    assert.deepEqual(reads, [false, true]);
    await time.advance(30_000);
    assert.deepEqual(reads, [false, true], 'Both groups reuse independently validated data');
    assert.deepEqual(probes[0], [
        {name: 'fixture', uuid: 'fixture-uuid'}, {name: 'fixture', uuid: 'fixture-uuid', includeNph: true},
    ]);
    await time.advance(15_000);
    assert.deepEqual(reads, [false, true, true], 'Tracker-only expiry refreshes just the NPH group');
    assert.equal(delivered.get(tracker).data.rnph, 30);
    rnph = 0;
    await time.advance(1_000);
    assert.deepEqual(reads, [false, true, true, true], 'The expiry read retries if the tracker clock lagged');
    assert.equal(delivered.get(tracker).data.rnph, 0);
    assert.equal(delivered.get(tracker).data.count, 1);

    trackerRevision = 'dede6813-5337-4fe3-927f-c18ae1fd9711';
    rnph = 60;
    await time.advance(14_000);
    assert.deepEqual(reads, [false, true, true, true, true], 'A silent tracker edit leaves hidden-NPH groups warm');
    assert.equal(delivered.get(tracker).data.rnph, 60);

    nphEpoch = null;
    await time.advance(30_000);
    assert.deepEqual(reads, [false, true, true, true, true, true], 'Loss of the tracker marker refreshes only the NPH group');
    broker.clear();
}

{
    const time = clock(), reads = [], delivered = [];
    const broker = new SnapshotBroker({...time, fetchSnapshot: () => {
        const read = deferred(); reads.push(read); return read.promise;
    }, send: (client, message) => delivered.push([client, message])});
    const a = {}, b = {}, c = {}, d = {}, future = {};
    await time.advance(100);
    broker.add(a, normal); reads[0].resolve(output(1)); await settle();
    assert.equal(delivered.length, 1);
    await time.advance(50);
    const newerSeed = spec('kind=session&name=fixture&since=150');
    broker.add(b, newerSeed); broker.add(c, newerSeed);
    assert.equal(delivered.length, 1, 'A cached WS snapshot cannot overwrite a newer rendered seed');
    assert.equal(reads.length, 2, 'Newer seed joins share one fresh read');
    reads[1].resolve(output(2)); await settle();
    assert.equal(delivered.length, 4, 'Fresh data fans out to old and seeded clients');
    broker.add(d, spec('kind=session&name=fixture&since=149'));
    assert.equal(reads.length, 2, 'A retained snapshot newer than the seed needs no fetch');
    assert.equal(delivered.at(-1)[0], d);
    broker.add(future, spec('kind=session&name=fixture&since=9007199254740991'));
    assert.equal(reads.length, 2, 'Future hint is clamped to the join clock');
    assert.equal(delivered.at(-1)[0], future);
    const group = broker.groups.get(normal.key);
    broker.clear();
    assert.equal(group.clients.size, 0, 'Shutdown releases per-client seed timestamps');
    assert.equal(broker.byClient.size, 0); assert.equal(time.timers.size, 0);
}

{
    const time = clock(), reads = [], delivered = [];
    const broker = new SnapshotBroker({...time, fetchSnapshot: () => {
        const read = deferred(); reads.push(read); return read.promise;
    }, send: (client, message) => delivered.push([client, message])});
    const old = {}, seeded = {}, sameSeed = {}, future = {};
    await time.advance(100);
    broker.add(old, normal);
    await time.advance(50);
    broker.add(seeded, spec('kind=session&name=fixture&since=150'));
    broker.add(sameSeed, spec('kind=session&name=fixture&since=150'));
    reads[0].resolve(output(1)); await settle();
    assert.deepEqual(delivered.map(([client]) => client), [old],
        'An older in-flight read cannot overwrite either newer seed');
    assert.equal(reads.length, 2, 'One follow-up read serves all newer seeds');
    reads[1].resolve(output(2)); await settle();
    assert.deepEqual(delivered.slice(1).map(([client]) => client), [old, seeded, sameSeed]);
    assert.equal(reads.length, 2);
    await time.advance(25);
    broker.add(future, spec('kind=session&name=fixture&since=9007199254740991'));
    assert.equal(reads.length, 3);
    reads[2].resolve(output(3)); await settle();
    assert.equal(delivered.at(-1)[0], future);
    assert.equal(reads.length, 3, 'A clamped future hint cannot cause an infinite dirty rerun');
    broker.remove(seeded);
    assert.equal(broker.groups.get(normal.key).clients.has(seeded), false);
    broker.clear();
}

{
    const time = clock(), reads = [], delivered = [];
    const broker = new SnapshotBroker({...time, fetchSnapshot: () => {
        const read = deferred(); reads.push(read); return read.promise;
    }, send: (client, message) => delivered.push([client, message])});
    const a = {}, b = {}, c = {};
    assert.ok(broker.add(a, normal)); assert.ok(broker.add(b, normal));
    assert.equal(reads.length, 1, 'Identical in-flight subscriptions share one read');
    reads[0].resolve(output()); await settle();
    assert.equal(delivered.length, 2);
    assert.deepEqual(JSON.parse(delivered[0][1]), {type: 'snapshot', version: 1, sequence: 1, data: output().data});
    assert.ok(broker.add(c, normal));
    assert.equal(reads.length, 1, 'Loaded active group supplies its retained snapshot');
    assert.equal(delivered.length, 3);
    assert.equal(time.timers.size, 1, 'All groups use one freshness timer');
    broker.notify('unrelated'); assert.equal(reads.length, 1);
    broker.notify('fixture-uuid'); assert.equal(reads.length, 2);
    for (let i = 0; i < 100; i++) broker.notify('fixture-uuid');
    reads[1].resolve(output(2)); await settle();
    assert.equal(reads.length, 3, 'Events during a read require one following read');
    reads[2].resolve(output(3)); await settle();
    assert.equal(JSON.parse(delivered.at(-1)[1]).sequence, 3);
    await time.advance(29_999); assert.equal(reads.length, 3);
    await time.advance(1); assert.equal(reads.length, 4, 'Rolling windows refresh with no ingest event');
    reads[3].resolve(output(4)); await settle();
    broker.remove(a); broker.remove(b); broker.remove(c);
    assert.equal(broker.groups.size, 0); assert.equal(broker.byUuid.size, 0);
    assert.equal(broker.byClient.size, 0); assert.equal(time.timers.size, 0);
    broker.clear();
}

{
    const time = clock(), reads = [];
    const nethers = spec('kind=nethers&name=fixture');
    const broker = new SnapshotBroker({...time, fetchSnapshot: async subscription => {
        reads.push(subscription.key);
        return netherOutput();
    }, send: () => {}});
    broker.add({}, nethers); await settle();
    await time.advance(30_000);
    assert.equal(reads.length, 1, 'A quiet nether overlay skips the thirty-second query');
    await time.advance(30_000);
    assert.equal(reads.length, 2, 'A quiet nether overlay still refreshes after one minute');
    broker.notify('fixture-uuid'); await settle();
    assert.equal(reads.length, 3, 'Run updates still trigger an immediate nether snapshot');
    broker.clear();
}

{
    const time = clock(), reads = [], delivered = new Map();
    let current = netherOutput();
    const broker = new SnapshotBroker({...time, maxClientsPerGroup: 1,
        fetchSnapshot: async subscription => {reads.push(subscription.params); return current;},
        send: (client, message) => delivered.set(client, JSON.parse(message)),
    });
    const clients = Array.from({length: 4}, (_, decimals) => ({decimals}));
    for (const client of clients) {
        assert.ok(broker.add(client, spec(`kind=nethers&name=fixture&nph=false&dp=${client.decimals}`)));
    }
    assert.equal(broker.add({}, spec('kind=nethers&name=fixture&nph=false&dp=0')), false);
    await settle();
    assert.equal(reads.length, 1, 'Four precisions share one initial read');
    assert.equal(reads[0].get('dp'), '3');
    assert.equal(reads[0].get('nph'), 'false');
    assert.deepEqual(clients.map(client => delivered.get(client).data.avg), ['1:23', '1:23.4', '1:23.45', '1:23.456']);

    current = netherOutput(2, '2:01.007');
    broker.notify('fixture-uuid');
    await settle();
    assert.equal(reads.length, 2, 'A run event refreshes all precisions immediately');
    assert.deepEqual(clients.map(client => delivered.get(client).data.avg), ['2:01', '2:01.0', '2:01.00', '2:01.007']);

    current = netherOutput(0, '0:00.000');
    await time.advance(59_999);
    assert.equal(reads.length, 2);
    await time.advance(1);
    assert.equal(reads.length, 3, 'One quiet poll refreshes all precisions at the same deadline');
    assert.deepEqual(clients.map(client => delivered.get(client).data), [
        {count: 0, avg: '0:00', rnph: 0, uuid: 'fixture-uuid'},
        {count: 0, avg: '0:00.0', rnph: 0, uuid: 'fixture-uuid'},
        {count: 0, avg: '0:00.00', rnph: 0, uuid: 'fixture-uuid'},
        {count: 0, avg: '0:00.000', rnph: 0, uuid: 'fixture-uuid'},
    ]);
    broker.clear();
}

{
    const time = clock(), reads = [], delivered = [];
    const broker = new SnapshotBroker({...time, fetchSnapshot: (_spec, signal) => {
        const read = {...deferred(), signal}; reads.push(read); return read.promise;
    }, send: (_client, message) => delivered.push(message)});
    const client = {};
    broker.add(client, normal);
    broker.notify('fixture-uuid'); // identity has not resolved yet
    reads[0].resolve(output()); await settle();
    assert.equal(reads.length, 2, 'Initial identity/event race requires a registered rerun');
    reads[1].resolve(output(2)); await settle();
    broker.notify('fixture-uuid'); assert.equal(reads.length, 3);
    broker.notify('fixture-uuid', 'reloadPage');
    assert.equal(reads[2].signal.aborted, true);
    const before = delivered.length;
    broker.notify('fixture-uuid'); // refresh after reload, while the old read settles
    reads[2].resolve(output(999)); await settle();
    assert.equal(reads.length, 4);
    assert.equal(delivered.length, before, 'Reload blocks an older in-flight result');
    assert.equal(delivered.at(-1), 'reloadPage');
    reads[3].resolve(output(4)); await settle();
    assert.equal(JSON.parse(delivered.at(-1)).data.nether.count, 4);
    broker.notify('fixture-uuid');
    broker.remove(client); assert.equal(reads.at(-1).signal.aborted, true);
    const after = delivered.length;
    reads.at(-1).resolve(output(777)); await settle();
    assert.equal(delivered.length, after, 'Disconnect discards a result even if fetch ignores abort');
    assert.equal(time.timers.size, 0);
    broker.clear();
}

{
    const time = clock(), reads = [], messages = [];
    const broker = new SnapshotBroker({...time, maxGroups: 3, maxClientsPerGroup: 2, concurrency: 2,
        fetchSnapshot: () => { const read = deferred(); reads.push(read); return read.promise; },
        send: (_client, message) => messages.push(message)});
    const clients = Array.from({length: 6}, () => ({}));
    assert.ok(broker.add(clients[0], normal)); assert.ok(broker.add(clients[1], normal));
    assert.equal(broker.add(clients[2], normal), false, 'Per-group subscription count is bounded');
    const second = spec('kind=nethers&name=fixture'), third = spec('kind=session&name=other');
    broker.add(clients[2], second); broker.add(clients[3], third);
    assert.equal(broker.add(clients[4], spec('kind=session&name=fourth')), false);
    assert.equal(broker.active, 2); assert.equal(broker.pending.size, 1);
    reads[0].resolve(output()); await settle();
    assert.equal(reads.length, 3); assert.equal(broker.active, 2);
    reads[1].reject(new Error('temporary failure')); reads[2].resolve(output(1, ['other-uuid'])); await settle();
    assert.ok(messages.includes('{"type":"snapshot-error","version":1}'));
    for (let i = 0; i < 100; i++) broker.notify('fixture-uuid');
    // The healthy session group starts once; the failed nethers group obeys backoff.
    assert.equal(reads.length, 4);
    reads[3].resolve(output(2)); await settle();
    assert.equal(reads.length, 5, 'In-flight healthy invalidations coalesce into one rerun');
    reads[4].resolve(output(3)); await settle();
    const errors = messages.filter(message => message.includes('snapshot-error')).length;
    await time.advance(5_000); assert.equal(reads.length, 6);
    reads[5].reject(new Error('still unavailable')); await settle();
    assert.equal(messages.filter(message => message.includes('snapshot-error')).length, errors,
        'Repeated upstream failure does not repeatedly trigger browser fallback');
    broker.clear(); assert.equal(time.timers.size, 0); assert.equal(broker.pending.size, 0);
}

{
    const callbacks = [], cancelled = new Set(), sent = [];
    const delivery = new SnapshotDelivery((client, message) => sent.push([client, message]), {
        defer: callback => { callbacks.push(callback); return callbacks.length - 1; }, cancel: id => cancelled.add(id)});
    const clients = Array.from({length: 1_000}, () => ({}));
    for (const client of clients) { delivery.add(client, 'old'); delivery.add(client, 'latest'); }
    delivery.add(clients[0], 'reloadPage'); delivery.add(clients[0], 'newer');
    delivery.remove(clients[1]);
    assert.equal(callbacks.length, 1); assert.equal(delivery.pending.size, 999);
    callbacks[0](); assert.equal(sent.length, 256);
    assert.equal(sent[0][1], 'reloadPage'); assert.equal(sent[1][1], 'latest');
    callbacks[1](); assert.equal(sent.length, 512);
    delivery.clear(); assert.equal(delivery.pending.size, 0); assert.ok(cancelled.has(2));
}

{
    const controller = new AbortController();
    let request;
    const fetcher = createSnapshotFetcher({endpoint: 'http://127.0.0.1:5050/stats/api/obsSnapshot', token: 'fixture-token',
        fetchImpl: async (url, options) => { request = {url, options}; return new Response(JSON.stringify(output())); }});
    assert.deepEqual(await fetcher(normal, controller.signal), output());
    assert.equal(request.options.headers.authorization, 'Bearer fixture-token');
    assert.equal(request.options.redirect, 'error'); assert.equal(request.options.cache, 'no-store');
    assert.equal(request.url.searchParams.get('kind'), 'session');
    assert.equal(request.options.signal.aborted, false);
    controller.abort(); assert.equal(request.options.signal.aborted, true);
    for (const response of [new Response('x', {status: 503}),
        new Response('x', {headers: {'content-length': '999999'}}),
        new Response('x'.repeat(33_000)), new Response('{invalid')]) {
        const invalid = createSnapshotFetcher({endpoint: 'http://localhost/snapshot', token: 'fixture', fetchImpl: async () => response});
        await assert.rejects(invalid(normal, new AbortController().signal));
    }
    let cancelled = false;
    const oversized = new Response(new ReadableStream({start(stream) {stream.enqueue(new Uint8Array(33_000));},
        cancel() {cancelled = true;}}));
    const invalid = createSnapshotFetcher({endpoint: 'http://localhost/snapshot', token: 'fixture', fetchImpl: async () => oversized});
    await assert.rejects(invalid(normal, new AbortController().signal));
    assert.equal(cancelled, true, 'Oversized streams are stopped without unbounded buffering');
}
{
    const requests = [];
    const fetcher = createSnapshotFetcher({endpoint: 'http://localhost/snapshot', token: 'fixture-token',
        quietRevisions: true, fetchImpl: async (_, options) => {
            requests.push(options.headers);
            return Response.json(netherOutput());
        }});
    const signal = new AbortController().signal;
    await fetcher(spec('kind=nethers&name=fixture&nph=true'), signal);
    await fetcher(spec('kind=nethers&name=fixture&nph=false'), signal);
    assert.equal(requests[0]['x-obs-nph-quiet'], '1');
    assert.equal(requests[1]['x-obs-nph-quiet'], undefined);
    assert.ok(requests.every(headers => headers['x-obs-quiet'] === '1'));
}
{
    let request;
    const players = [{name: 'fixture', uuid: 'fixture-uuid'}];
    const probe = createQuietRevisionFetcher({endpoint: 'http://localhost/snapshot', token: 'fixture-token',
        fetchImpl: async (url, options) => {
            request = {url, options};
            return Response.json({epoch: null, revisions: [null]});
        }});
    assert.deepEqual(await probe(players, new AbortController().signal), {epoch: null, revisions: [null]});
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers.authorization, 'Bearer fixture-token');
    assert.deepEqual(JSON.parse(request.options.body), {players});
}
console.log('PASS: shared snapshots, canonical variants, UUID isolation, initial/event/reload races, bounded queue/body/fanout, rolling freshness, fallback backoff and idle cleanup');
