import assert from "node:assert/strict";
import {test} from "node:test";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {SWRConfig, unstable_serialize} from "swr";
import PlayerHead from "../app/components/PlayerHead";
import {batchLookup, fallbackHead, headUrl, lookupProfile, playerId, profileIcon} from "../app/playerProfiles";

const id = "0123456789abcdef0123456789abcdef";
const texture = "a".repeat(64);
const row = {id, username: "Player", texture, pending: false};

test("player IDs and immutable texture paths are validated", () => {
    assert.equal(playerId("01234567-89AB-CDEF-0123-456789abcdef"), id);
    assert.equal(playerId("NotAUuid"), undefined);
    assert.equal(playerId(id + "&live=1"), undefined);
    assert.ok(headUrl(row)?.endsWith(`/heads/${texture}.png`));
    assert.equal(headUrl({...row, texture: "../test"}), undefined);
    assert.equal(headUrl({...row, texture: null}), undefined);
});

test("batch by UUID, handle out-of-order replies and separate live traffic", async t => {
    const batches: [number, string | null][] = [];
    t.mock.method(globalThis, "fetch", async (url: string) => {
        const params = new URL(url).searchParams;
        const ids = params.get("ids")!.split(",");
        batches.push([ids.length, params.get("live")]);
        return new Response(JSON.stringify(ids.reverse().map(id => ({...row, id}))));
    });
    const lookup = batchLookup(false);
    const ids = Array.from({length: 51}, (_, i) => i.toString(16).padStart(32, "0"));
    const replies = ids.map(lookup);
    assert.equal(lookup(ids[0]), replies[0]);
    const live = batchLookup(true)(ids[0]);
    assert.deepEqual((await Promise.all(replies)).map(profile => profile.id), ids);
    assert.equal((await live).id, ids[0]);
    assert.deepEqual(batches, [[50, "0"], [1, "0"], [1, "1"]]);
});

test("missing or unavailable profiles leave other rows usable and allow retries", async t => {
    let ok = true;
    t.mock.method(globalThis, "fetch", async () => ok ? new Response(JSON.stringify([row])) : new Response(null, {status: 503}));
    const lookup = batchLookup(false);
    const good = lookup(id);
    await assert.rejects(lookup("0".repeat(32)), /Missing player/);
    assert.equal((await good).username, row.username);
    assert.equal(await profileIcon(id), headUrl(row));
    ok = false;
    assert.equal(await lookupProfile(id), undefined);
    assert.equal(await profileIcon(id), fallbackHead(id));
    await assert.rejects(lookup(id), /503/);
    ok = true;
    assert.deepEqual(await lookup(id), row);
});

test("render resolved, pending and skinless players without changing their display names", () => {
    function render(profile: {texture: string | null; pending: boolean}) {
        const fallback = {[unstable_serialize(["player-profile", id, true])]: {...row, ...profile}};
        return renderToStaticMarkup(createElement(SWRConfig, {value: {fallback}},
            createElement(PlayerHead, {uuid: id, alt: "HistoricalName", live: true})));
    }
    const html = render({texture, pending: false});
    assert.ok(html.includes(`src="${headUrl(row)}"`));
    assert.ok(html.includes('alt="HistoricalName"'));
    assert.ok(render({texture, pending: true}).includes(`src="${headUrl(row)}"`));
    assert.ok(render({texture: null, pending: true}).includes(`src="${fallbackHead(id)}"`));
});
