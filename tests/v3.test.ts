import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createV3Api, normalizeChannelMessage, pollPercent } from "../apps/web/src/lib/app/v3";
import type { SessionLike } from "../apps/web/src/lib/app/api";

function fake(responses: Record<string, unknown>) {
  const calls: Array<{path:string;method?:string;body?:string}> = [];
  const session: SessionLike = {
    async authedJson<T>(path:string):Promise<T>{calls.push({path}); if(!(path in responses)) throw new Error(path); return responses[path] as T;},
    async authedFetch(path,init){calls.push({path,method:init?.method,body:init?.body}); const k=`${init?.method} ${path}`; if(!(k in responses)) throw new Error(k); return responses[k];},
  };
  return {session,calls};
}
test("channels use deployed list, follow, message and poll vote routes", async()=>{
  const f=fake({
    "/v1/channels?filter=followed&limit=20":{items:[{id:"c1",title:"Notes",description:"",followerCount:3,messageCount:2,followed:true,owned:false,version:1}],nextCursor:null,hasMore:false},
    "DELETE /v1/channels/c1/follow":{channelId:"c1",followed:false,followerCount:2},
    "POST /v1/channels/c1/messages/m1/poll/vote":{id:"p1",options:[{id:"a",text:"Yes",voteCount:3},{id:"b",text:"No",voteCount:1}],closesAt:"2026-12-16T00:00:00Z",closed:false,viewerOptionId:"a",totalVotes:4},
  }); const api=createV3Api(f.session);
  assert.equal((await api.channels("followed")).items[0].title,"Notes");
  assert.deepEqual(await api.followChannel("c1",false),{followed:false,followerCount:2});
  const poll=await api.voteChannel("c1","m1","a"); assert.equal(pollPercent(poll!.options[0],poll!.totalVotes),75);
  assert.equal(JSON.parse(f.calls.at(-1)!.body!).optionId,"a");
});
test("hidden poll counts stay hidden, never zero",()=>{
  const m=normalizeChannelMessage({id:"m",kind:"poll",text:"Q",poll:{id:"p",options:[{id:"a",text:"A",voteCount:null}],totalVotes:null,closesAt:"x"},reactions:{total:0,viewerReaction:null}});
  assert.equal(m.poll!.options[0].voteCount,null); assert.equal(pollPercent(m.poll!.options[0],null),null);
});
test("identity views and saved use server routes",async()=>{
  const f=fake({"/v1/profiles/ada/posts?limit=20&view=photos&sort=most-liked":{items:[],nextCursor:null,hasMore:false},"/v1/saves?limit=20":{items:[],nextCursor:null,hasMore:false}});
  const api=createV3Api(f.session); await api.identityPage("ada","posts",null,"photos","most-liked"); await api.identityPage("ada","saved");
  assert.equal(f.calls.length,2);
});
test("handle check is POST, no searched name in URL",async()=>{
  const f=fake({"POST /v1/handles/check":{handle:"ada",status:"available",rarity:"rare",watching:false}});
  const r=await createV3Api(f.session).checkHandle("@ada"); assert.equal(r.rarity,"rare"); assert.ok(!f.calls[0].path.includes("ada"));
});
test("v3 has no fake chat, payment, install-run or html sink",()=>{
  const src=["v3.ts","Surfaces.svelte","Hub.svelte","Shell.svelte"].map(x=>readFileSync(new URL(`../apps/web/src/lib/app/${x}`,import.meta.url),"utf8")).join("\n");
  assert.ok(!src.includes("{@html")); assert.ok(!/\/v1\/(conversations|e2ee|commerce|creator\/payouts)/.test(src));
  assert.ok(!/\/install["'`]/.test(src));
});
test("liquid picker and theme-matched blur are present",()=>{
  const shell=readFileSync(new URL("../apps/web/src/lib/app/Shell.svelte",import.meta.url),"utf8");
  const css=readFileSync(new URL("../apps/web/src/lib/app/shell.css",import.meta.url),"utf8");
  assert.match(shell,/liquid-picker/); assert.match(css,/var\(--chrome\)/); assert.match(css,/overscroll-behavior:contain/);
});
