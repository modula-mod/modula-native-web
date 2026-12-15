// Web v3 surfaces, verified read-only against deployed Greenfield
// fd79f336d97bf38c0810b962714933fd6f23fd2d (migration 187) on 2026-12-15.
// Only registered routes appear here. No chat/E2EE, payments, contribution
// running, Moliboo chat or signing call exists in this file.
import { normalizeIdentity, normalizePost, normalizeProduct, type Identity, type Page, type Post, type Product, type SessionLike } from "./api";
type Row=Record<string,unknown>;
const row=(v:unknown):Row=>typeof v==="object"&&v!==null&&!Array.isArray(v)?v as Row:{};
const rows=(v:unknown):Row[]=>Array.isArray(v)?v.map(row):[];
const str=(v:unknown)=>typeof v==="string"&&v.trim()?v:undefined;
const num=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:0;
const opt=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:null;
const bool=(v:unknown)=>v===true;
const enc=encodeURIComponent;
function page<T>(v:unknown,m:(x:unknown)=>T):Page<T>{const r=row(v);const items=(Array.isArray(v)?v:Array.isArray(r.items)?r.items:[]).map(m);const nextCursor=str(r.nextCursor)??null;return{items,nextCursor,hasMore:bool(r.hasMore)||nextCursor!==null}}
const qs=(o:Record<string,string|number|null|undefined>)=>{const p=new URLSearchParams();for(const[k,v]of Object.entries(o))if(v!==undefined&&v!==null&&v!=="")p.set(k,String(v));const s=p.toString();return s?`?${s}`:""};

export interface Channel{id:string;title:string;description:string;icon:string|null;ownerHandle:string|null;followerCount:number;messageCount:number;followed:boolean;owned:boolean;version:number;createdAt:string}
export interface PollOption{id:string;text:string;voteCount:number|null}
export interface ChannelPoll{id:string;question:string|null;options:PollOption[];closesAt:string;closed:boolean;viewerOptionId:string|null;totalVotes:number|null;allowVoteChanges:boolean}
export interface ChannelMessage{id:string;kind:string;text:string|null;media:{kind:string;url:string}|null;poll:ChannelPoll|null;reactionTotal:number;viewerReaction:string|null;createdAt:string}
export function normalizeChannel(v:unknown):Channel{const r=row(v);return{id:str(r.id)??"",title:str(r.title)??"Channel",description:typeof r.description==="string"?r.description:"",icon:str(r.icon)??null,ownerHandle:str(r.ownerHandle)??null,followerCount:num(r.followerCount),messageCount:num(r.messageCount),followed:bool(r.followed),owned:bool(r.owned),version:num(r.version),createdAt:str(r.createdAt)??""}}
export function normalizePoll(v:unknown):ChannelPoll|null{if(!v||typeof v!=="object")return null;const r=row(v);return{id:str(r.id)??"",question:str(r.question)??null,options:rows(r.options).map(o=>({id:str(o.id)??"",text:str(o.text)??"",voteCount:opt(o.voteCount)})).filter(o=>o.id&&o.text),closesAt:str(r.closesAt)??"",closed:bool(r.closed)||r.status==="cancelled",viewerOptionId:str(r.viewerOptionId)??null,totalVotes:opt(r.totalVotes),allowVoteChanges:bool(r.allowVoteChanges)}}
export function normalizeChannelMessage(v:unknown):ChannelMessage{const r=row(v),m=row(r.media),x=row(r.reactions);return{id:str(r.id)??"",kind:str(r.kind)??"text",text:typeof r.text==="string"?r.text:null,media:str(m.url)?{kind:str(m.kind)??"photo",url:str(m.url)!}:null,poll:normalizePoll(r.poll),reactionTotal:num(x.total),viewerReaction:str(x.viewerReaction)??null,createdAt:str(r.createdAt)??""}}
export interface Community{id:string;name:string;description:string;category:string;visibility:string;memberCount:number;membership:string;viewerRole:string|null;version:number}
export const normalizeCommunity=(v:unknown):Community=>{const r=row(row(v).community??v);return{id:str(r.id)??"",name:str(r.name)??"Community",description:typeof r.description==="string"?r.description:"",category:str(r.category)??"",visibility:str(r.visibility)??"public",memberCount:num(r.memberCount),membership:str(r.membership)??"none",viewerRole:str(r.viewerRole)??null,version:num(r.version)}};
export interface Simple{id:string;title:string;description:string;meta:string;count:number|null;on:boolean;version:number;createdAt:string;raw:Row}
const simple=(v:unknown):Simple=>{const r=row(v);return{id:str(r.id)??str(r.slug)??str(r.moduleId)??"",title:str(r.title)??str(r.name)??str(r.slug)??"Untitled",description:typeof r.description==="string"?r.description:"",meta:[str(r.author),str(r.ownerHandle)?`@${str(r.ownerHandle)}`:undefined,str(r.status),str(r.kind),str(r.category)].filter(Boolean).join(" · "),count:opt(r.memberCount)??opt(r.followerCount)??opt(r.itemCount)??opt(r.listenerCount),on:bool(r.followed)||bool(r.pinned),version:num(r.version),createdAt:str(r.createdAt)??str(r.updatedAt)??"",raw:r}};
export interface Draft{id:string;text:string;audience:string;state:string;version:number;updatedAt:string}
export interface Reel{id:string;caption:string;author:Identity;post:Post|null;likeCount:number;replyCount:number}
export interface ProductDetail{product:Product;publisherId:string;platforms:string[];permissions:string[];versions:Simple[];reviews:Simple[];publisher:Simple|null}
export interface HandleCheck{handle:string;status:string;rarity:string|null;watching:boolean}

export function createV3Api(session:SessionLike){
 const get=<T>(p:string)=>session.authedJson<T>(p);
 const send=(p:string,method:string,body?:unknown)=>session.authedFetch(p,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});
 return{
  channels:(filter="all",cursor?:string|null)=>get(`/v1/channels${qs({filter,limit:20,cursor})}`).then(v=>page(v,normalizeChannel)),
  channel:async(id:string)=>normalizeChannel(await get(`/v1/channels/${enc(id)}`)),
  channelMessages:(id:string,cursor?:string|null)=>get(`/v1/channels/${enc(id)}/messages${qs({limit:20,cursor})}`).then(v=>page(v,normalizeChannelMessage)),
  followChannel:async(id:string,on:boolean)=>{const r=row(await send(`/v1/channels/${enc(id)}/follow`,on?"POST":"DELETE"));return{followed:bool(r.followed),followerCount:num(r.followerCount)}},
  createChannel:async(title:string,description:string)=>normalizeChannel(await send("/v1/channels","POST",{title:title.trim(),description:description.trim()})),
  postChannel:async(id:string,text:string)=>normalizeChannelMessage(await send(`/v1/channels/${enc(id)}/messages`,"POST",{kind:"text",text:text.trim()})),
  reactChannel:async(id:string,mid:string,type:string|null)=>{const r=row(await send(`/v1/channels/${enc(id)}/messages/${enc(mid)}/react`,"POST",{type}));return{total:num(r.total),viewerReaction:str(r.viewerReaction)??null}},
  voteChannel:async(id:string,mid:string,optionId:string)=>normalizePoll(await send(`/v1/channels/${enc(id)}/messages/${enc(mid)}/poll/vote`,"POST",{optionId})),
  createChannelPoll:async(id:string,mid:string,options:string[])=>normalizePoll(await send(`/v1/channels/${enc(id)}/messages/${enc(mid)}/poll`,"POST",{options,closesAt:new Date(Date.now()+864e5).toISOString(),allowVoteChanges:true,resultsVisibility:"afterVote"})),

  communities:(cursor?:string|null)=>get(`/v1/communities${qs({limit:20,cursor})}`).then(v=>page(v,normalizeCommunity)),
  community:async(id:string)=>normalizeCommunity(await get(`/v1/communities/${enc(id)}`)),
  communityPosts:(id:string,cursor?:string|null)=>get(`/v1/communities/${enc(id)}/posts${qs({limit:20,cursor})}`).then(v=>page(v,x=>normalizePost(row(x).post??x))),
  joinCommunity:(id:string,on:boolean)=>send(`/v1/communities/${enc(id)}/${on?"join":"leave"}`,"POST"),
  createCommunity:async(name:string,category:string,description:string)=>normalizeCommunity(await send("/v1/communities","POST",{name:name.trim(),category:category.trim(),description:description.trim(),visibility:"public",discoverable:true,membershipPolicy:"open",postingPolicy:"members"})),

  reels:async(scope="forYou"):Promise<Reel[]>=>{const v=await get<unknown>(`/v1/reels${qs({scope})}`);return (Array.isArray(v)?v:rows(row(v).items)).map(x=>{const r=row(x);return{id:str(r.id)??"",caption:typeof r.caption==="string"?r.caption:"",author:normalizeIdentity(r.author),post:r.post?normalizePost(r.post):null,likeCount:num(r.likeCount),replyCount:num(r.replyCount)}}).filter(r=>r.id)},
  saves:(cursor?:string|null)=>get(`/v1/saves${qs({limit:20,cursor})}`).then(v=>page(v,normalizePost)),
  collections:()=>get(`/v1/me/collections${qs({limit:50})}`).then(v=>page(v,simple)),
  collectionItems:(id:string)=>get(`/v1/me/collections/${enc(id)}/items${qs({limit:50})}`).then(v=>page(v,x=>row(x).post?normalizePost(row(x).post):null).items.filter((x):x is Post=>!!x)),
  drafts:()=>get(`/v1/me/drafts${qs({limit:50})}`).then(v=>page(v,x=>{const r=row(x);return{id:str(r.id)??"",text:typeof r.text==="string"?r.text:"",audience:str(r.audience)??"public",state:str(r.state)??"editing",version:num(r.version),updatedAt:str(r.updatedAt)??""} as Draft})),
  publishDraft:(d:Draft)=>send(`/v1/me/drafts/${enc(d.id)}/publish`,"POST",{expectedVersion:d.version}),
  deleteDraft:(d:Draft)=>send(`/v1/me/drafts/${enc(d.id)}${qs({expectedVersion:d.version})}`,"DELETE"),
  saveDraft:(text:string)=>send("/v1/me/drafts","POST",{text:text.trim()}),
  feeds:async()=>{const v=await get<unknown>("/v1/feeds");return (Array.isArray(v)?v:rows(row(v).items)).map(simple)},
  feedItems:(id:string,cursor?:string|null)=>get(`/v1/feeds/${enc(id)}/items${qs({limit:20,cursor})}`).then(v=>page(v,normalizePost)),
  pinFeed:(id:string,on:boolean)=>send(`/v1/feeds/${enc(id)}/pin`,on?"POST":"DELETE"),
  starterPacks:()=>get(`/v1/starter-packs${qs({limit:50})}`).then(v=>page(v,simple)),
  starterPack:async(id:string)=>{const r=row(await get(`/v1/starter-packs/${enc(id)}`));return{pack:simple(r),members:rows(r.members).map(m=>m.profile?normalizeIdentity(m.profile):null).filter((x):x is Identity=>!!x)}},
  followStarterPack:(id:string)=>send(`/v1/starter-packs/${enc(id)}/follow`,"POST"),
  topics:async()=>{const v=await get<unknown>("/v1/topics");return page(v,simple).items},
  topicItems:(slug:string,cursor?:string|null)=>get(`/v1/topics/${enc(slug)}/items${qs({limit:20,cursor})}`).then(v=>page(v,x=>normalizePost(row(x).post??x))),
  hashtag:async(tag:string,cursor?:string|null)=>{const r=row(await get(`/v1/hashtags/${enc(tag)}${qs({limit:20,cursor})}`));return{meta:r,posts:page(r.posts??r.page??r,normalizePost)}},
  audioRooms:()=>get(`/v1/audio-rooms${qs({limit:30})}`).then(v=>page(v,simple)),
  stories:async()=>{const v=row(await get("/v1/stories/rail"));return rows(v.items).map(r=>({id:str(r.groupId)??str(r.id)??"",title:str(row(r.author).displayName)??str(r.displayName)??str(r.handle)??"Story",handle:str(row(r.author).handle)??str(r.handle)??"",seen:bool(r.seen)})).filter(x=>x.id)},
  board:async()=>{const r=row(await get("/v1/board/layout"));return{ids:Array.isArray(r.boardWidgetIds)?r.boardWidgetIds.filter((x):x is string=>typeof x==="string"):[],version:num(r.version)}},
  creator:async(days=28)=>row(await get(`/v1/creator/insights${qs({days})}`)),
  legal:async()=>{const v=await get<unknown>("/v1/legal/policies");return page(v,simple).items},
  identityPage:(handle:string,kind:string,cursor?:string|null,view?:string,sort?:string)=>get(kind==="saved"?`/v1/saves${qs({limit:20,cursor})}`:`/v1/profiles/${enc(handle)}/${kind}${qs({limit:20,cursor,view,sort})}`).then(v=>page(v,normalizePost)),
  people:(handle:string,kind:string,cursor?:string|null)=>get(`/v1/profiles/${enc(handle)}/${kind}${qs({limit:20,cursor})}`).then(v=>page(v,normalizeIdentity)),

  productsPage:(cursor?:string|null)=>get(`/v1/registry/products${qs({productKind:"all",limit:50,cursor})}`).then(v=>page(v,normalizeProduct)),
  gubic:async()=>{const [games,cats]=await Promise.allSettled([get<unknown>(`/v1/gubic/games${qs({limit:50})}`),get<unknown>("/v1/gubic/categories")]);return{games:games.status==="fulfilled"?page(games.value,simple).items:[],categories:cats.status==="fulfilled"?page(cats.value,simple).items:[],error:games.status==="rejected"?games.reason:null}},
  productDetail:async(id:string):Promise<ProductDetail>=>{
    const detail=row(await get(`/v1/registry/products/${enc(id)}`));const product=normalizeProduct(detail.product??detail);
    const publisherId=str(detail.publisherId)??str(row(detail.product).publisherId)??"";
    const [versions,reviews,publisher]=await Promise.allSettled([
      get<unknown>(`/v1/registry/modules/${enc(id)}/versions`),
      get<unknown>(`/v1/registry/modules/${enc(id)}/reviews${qs({limit:20})}`),
      publisherId?get<unknown>(`/v1/registry/publishers/${enc(publisherId)}`):Promise.reject(new Error("No publisher id")),
    ]);
    const perms=detail.permissionRequirements??row(detail.product).permissionRequirements;
    return{product,publisherId,platforms:product.platforms,permissions:Array.isArray(perms)?perms.map(x=>typeof x==="string"?x:str(row(x).id)??str(row(x).name)??"").filter(Boolean):[],
      versions:versions.status==="fulfilled"?page(versions.value,x=>{const r=row(x);return{...simple(r),id:str(r.version)??str(r.id)??"",title:str(r.version)?`Version ${str(r.version)}`:simple(r).title,description:str(r.releaseNotes)??str(r.notes)??"",meta:[str(r.channel),str(r.status),str(r.publishedAt)].filter(Boolean).join(" · ")}}).items:[],
      reviews:reviews.status==="fulfilled"?page(reviews.value,x=>{const r=row(x);return{...simple(r),title:str(row(r.author).displayName)??str(r.authorHandle)??"Review",description:str(r.body)??str(r.text)??"",meta:opt(r.rating)!==null?`${opt(r.rating)} / 5`:""}}).items:[],
      publisher:publisher.status==="fulfilled"?simple(publisher.value):null};
  },
  checkHandle:async(handle:string):Promise<HandleCheck>=>{const r=row(await send("/v1/handles/check","POST",{handle:handle.trim().replace(/^@/,"")}));return{handle:str(r.handle)??handle,status:str(r.status)??"unknown",rarity:str(r.rarity)??null,watching:bool(r.watching)}},
  watchlist:async()=>{const v=await get<unknown>("/v1/me/handle-watchlist");return page(v,x=>{const r=row(x);return{handle:str(r.handle)??"",status:str(r.status)??"",rarity:str(r.rarity)??null,watching:true}}).items.filter(x=>x.handle)},
  watchHandle:(h:string,on:boolean)=>send(`/v1/me/handle-watchlist/${enc(h)}`,on?"PUT":"DELETE"),
 };
}
export type V3Api=ReturnType<typeof createV3Api>;
export const pollPercent=(o:PollOption,total:number|null)=>o.voteCount===null||!total?null:Math.round(o.voteCount/total*100);
