<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Avatar from "./Avatar.svelte"; import Icon from "./Icon.svelte"; import PostRow from "./PostRow.svelte"; import SectionState from "./SectionState.svelte";
  import { appErrorMessage, relativeTime, safeWebUrl, type AppApi, type Identity, type Post } from "./api";
  import { channelCanEngage, communityCanPost, communityCanTakePart, feedPageNotice, normalizeSimple, pollPercent, storyRingLabel, CREATOR_VIEW_KEYS, type AudioRoom, type AudioRooms, type Channel, type ChannelMessage, type ChannelPoll, type Community, type CommunityEvent, type CommunityMember, type CreatorInsights, type Draft, type Reel, type Simple, type StarterPackFollow, type StoryGroup, type StoryRailEntry, type V3Api } from "./v3";
  import { hashFor, type RouteParams } from "./registry";
  import { resolveMedia } from "./media";
  import { session } from "../session.svelte";
  import { createRequestSequencer } from "./requests";
  export type Surface="channels"|"communities"|"reels"|"saved"|"drafts"|"feeds"|"packs"|"rooms"|"stories"|"creator"|"topics";
  let {view,api,v3,myHandle,params,onIdentity,onPost,go}:{view:Surface;api:AppApi;v3:V3Api;myHandle:string;params:RouteParams;onIdentity:(h:string)=>void;onPost:(id:string)=>void;go:(v:string,p?:RouteParams)=>void}=$props();
  let loadState = $state<"loading"|"ready"|"error">("loading");
  let error = $state(""); let action = $state(""); let busy = $state("");
  let channels = $state<Channel[]>([]); let channel = $state<Channel|null>(null);
  let messages = $state<ChannelMessage[]>([]); let filter = $state("all");
  let cursor = $state<string|null>(null); let more = $state(false);
  let communities = $state<Community[]>([]); let community = $state<Community|null>(null);
  let posts = $state<Post[]>([]); let items = $state<Simple[]>([]);
  let drafts = $state<Draft[]>([]); let reels = $state<Reel[]>([]); let selectedReel = $state("");
  let people = $state<Identity[]>([]); let rooms = $state<AudioRooms|null>(null);
  let collectionsError = $state(""); let collectionsMore = $state(false); let feedNotice = $state("");
  let detailError = $state(""); let unavailableCollectionItems = $state(0);
  // One generation per load/open of this surface; load-more captures the
  // generation that produced its cursor, so a slow page can never land
  // under a collection or list the person has already left.
  const surfaceRequests = createRequestSequencer();
  let packResult = $state<StarterPackFollow|null>(null); let unavailableMembers = $state(0);
  let creator = $state<CreatorInsights|null>(null);
  let stories = $state<StoryRailEntry[]>([]);
  let title = $state(""); let description = $state(""); let draft = $state("");
  let pollA = $state(""); let pollB = $state(""); let selected = $state<Simple|null>(null); let query = $state("");
  // B13 depth state. Deep links arrive as params.id (Shell keys this
  // component by view+params); opening an object writes the real hash,
  // so back/forward and in-session links name the object. The session is
  // memory-only, so a reload still signs out — never claimed otherwise.
  let reelScope = $state<"forYou"|"following">("forYou");
  let creatorDays = $state(28);
  let room = $state<AudioRoom|null>(null);
  let story = $state<StoryGroup|null>(null);
  let packFeeds = $state<Simple[]>([]);
  let cTab = $state("posts");
  let members = $state<CommunityMember[]>([]); let events = $state<CommunityEvent[]>([]);
  let cPolls = $state<ChannelPoll[]>([]);
  let tabCursor = $state<Record<string,string|null>>({}); let tabError = $state("");
  let tabLoaded = $state<Record<string,boolean>>({});
  let vis = $state<"public"|"private">("public");
  let joinPolicy = $state<"open"|"approval">("open");
  let postPolicy = $state<"members"|"moderators">("members");
  let editTitle = $state(""); let editDescription = $state("");
  let mediaSrc = $state<Record<string,string>>({}); let mediaFailed = $state<Record<string,boolean>>({});
  const revokes: Array<()=>void> = [];
  onDestroy(()=>revokes.forEach(r=>r()));
  // Authed media through the blob loader (a plain <img> 401s on API
  // media). Stills resolve when shown; video/voice only on request.
  async function showMedia(key:string,url:string,onShown?:()=>void){
    if(mediaSrc[key])return;
    try{const m=await resolveMedia(url,u=>session.authedBlob(u));
      if(!m){mediaFailed={...mediaFailed,[key]:true};return}
      revokes.push(m.revoke);mediaSrc={...mediaSrc,[key]:m.src};onShown?.();
    }catch{mediaFailed={...mediaFailed,[key]:true}}
  }
  const openHash=(id:string)=>{const h=hashFor(view,{id});if(location.hash!==h)location.hash=h};
  const shownItems=$derived(items.filter(i=>!query||`${i.title} ${i.description} ${i.meta}`.toLowerCase().includes(query.toLowerCase())));
  async function load(){
    // A named object in the hash opens that object, not the list.
    if(params.id&&view!=="drafts"&&view!=="creator")return openById(params.id);
    const current=surfaceRequests.begin();loadState="loading";error="";channel=null;community=null;selected=null;room=null;story=null;posts=[];cursor=null;more=false;feedNotice="";packResult=null;collectionsError="";detailError="";unavailableCollectionItems=0;try{
    if(view==="channels"){const p=await v3.channels(filter);if(!current())return;channels=p.items;cursor=p.nextCursor;more=p.hasMore}
    else if(view==="communities"){const p=await v3.communities();if(!current())return;communities=p.items;cursor=p.nextCursor;more=p.hasMore}
    else if(view==="reels"){const r=await v3.reels(reelScope);if(!current())return;reels=r;selectedReel=reels[0]?.id??""}
    else if(view==="saved"){const [p,c]=await Promise.allSettled([v3.saves(),v3.collections()]);
      if(!current())return;
      if(p.status==="rejected") throw p.reason;
      posts=p.value.items;cursor=p.value.nextCursor;more=p.value.hasMore;
      // A collections failure is said, never a false "no collections".
      if(c.status==="fulfilled"){items=c.value.items;collectionsMore=c.value.hasMore} else {items=[];collectionsError=appErrorMessage(c.reason)}}
    else if(view==="drafts"){const p=await v3.drafts();if(!current())return;drafts=p.items;cursor=p.nextCursor;more=p.hasMore}
    else if(view==="feeds"){const r=await v3.feeds();if(!current())return;items=r}
    else if(view==="packs"){const r=await v3.starterPacks();if(!current())return;items=r}
    else if(view==="rooms"){const r=await v3.audioRooms();if(!current())return;rooms=r}
    else if(view==="topics"){const r=await v3.topics();if(!current())return;items=r}
    else if(view==="stories"){const r=await v3.stories();if(!current())return;stories=r}
    else if(view==="creator"){const r=await v3.creator(creatorDays);if(!current())return;creator=r}
    if(current())loadState="ready"}catch(e){if(current()){error=appErrorMessage(e);loadState="error"}}}
  // A stale generation neither assigns nor reports its error; a current
  // load-more failure leaves the items and cursor untouched, so the same
  // page can simply be retried — never a false empty list.
  async function act<T>(key:string,fn:()=>Promise<T>,current?:()=>boolean):Promise<T|undefined>{if(busy)return undefined;busy=key;action="";try{return await fn()}catch(e){if(!current||current())action=appErrorMessage(e);return undefined}finally{if(busy===key)busy=""}}
  async function openChannel(c:Channel|string){if(busy)return;const id=typeof c==="string"?c:c.id;const current=surfaceRequests.begin();if(typeof c!=="string")channel=c;cursor=null;more=false;detailError="";loadState="loading";try{const d=await v3.channel(id);if(!current())return;channel=d;editTitle=d.title;editDescription=d.description;const p=await v3.channelMessages(id);if(!current())return;messages=p.items;cursor=p.nextCursor;more=p.hasMore;loadState="ready";messages.filter(m=>m.media?.kind==="photo").forEach(m=>void showMedia(m.id,m.media!.url))}catch(e){if(current()){channel=null;error=appErrorMessage(e);loadState="error"}}}
  async function openCommunity(c:Community|string){if(busy)return;const id=typeof c==="string"?c:c.id;const current=surfaceRequests.begin();if(typeof c!=="string")community=c;cursor=null;more=false;detailError="";cTab="posts";members=[];events=[];cPolls=[];tabCursor={};tabLoaded={};tabError="";loadState="loading";try{const d=await v3.community(id);if(!current())return;community=d;const p=await v3.communityPosts(id);if(!current())return;posts=p.items;cursor=p.nextCursor;more=p.hasMore;loadState="ready"}catch(e){if(current()){community=null;error=appErrorMessage(e);loadState="error"}}}
  // Community tabs load lazily, each with its own cursor and error: a
  // failed events page is said, never an empty events list.
  async function openTab(tab:string){cTab=tab;tabError="";if(tab==="posts"||tabLoaded[tab]||!community)return;await moreTab(tab)}
  async function moreTab(tab:string){if(!community)return;const id=community.id;const cur=tabLoaded[tab]?tabCursor[tab]:null;if(tabLoaded[tab]&&!cur)return;const current=surfaceRequests.capture();await act(`tab-${tab}`,async()=>{try{
    if(tab==="members"){const p=await v3.communityMembers(id,cur);if(!current())return;members=[...members,...p.items.filter(x=>!members.some(y=>y.actorId===x.actorId))];tabCursor={...tabCursor,[tab]:p.nextCursor}}
    else if(tab==="events"){const p=await v3.communityEvents(id,cur);if(!current())return;events=fresh(events,p.items);tabCursor={...tabCursor,[tab]:p.nextCursor}}
    else if(tab==="polls"){const p=await v3.communityPolls(id,cur);if(!current())return;cPolls=fresh(cPolls,p.items);tabCursor={...tabCursor,[tab]:p.nextCursor}}
    tabLoaded={...tabLoaded,[tab]:true};
  }catch(e){if(current())tabError=appErrorMessage(e)}},current)}
  async function openById(id:string){const current=surfaceRequests.begin();loadState="loading";error="";try{
    if(view==="channels")return openChannel(id);
    if(view==="communities")return openCommunity(id);
    if(view==="reels"){const r=await v3.reel(id);if(!current())return;reels=[r];selectedReel=r.id}
    else if(view==="rooms"){const caps=await v3.audioRooms();if(!current())return;rooms=caps;if(caps.enabled){const r=await v3.audioRoom(id);if(!current())return;room=r}}
    else if(view==="stories"){const g=await v3.storyGroup(id);if(!current())return;story=g;
      // Images resolve now and are marked viewed only once shown;
      // video waits for a tap, so nothing is marked unseen.
      g.items.filter(i=>i.status==="ready"&&i.mediaKind==="image"&&i.mediaUrl).forEach(i=>void showMedia(i.itemId,i.mediaUrl!,()=>{if(!g.isOwner&&!i.viewed)void v3.markStoryViewed(i.itemId).catch(()=>{})}))}
    else if(view==="feeds"){const f=await v3.feed(id);if(!current())return;loadState="ready";return openItem(f)}
    else if(view==="topics"){const f=await v3.topic(id);if(!current())return;loadState="ready";return openItem(f)}
    else if(view==="packs"){loadState="ready";return openItem(normalizeSimple({id,title:"Starter pack"}))}
    else if(view==="saved"){const c=await v3.collections();if(!current())return;items=c.items;const f=c.items.find(x=>x.id===id);if(!f)throw new Error("That collection is not among your first 50 collections.");loadState="ready";return openItem(f)}
    if(current())loadState="ready"}catch(e){if(current()){error=appErrorMessage(e);loadState="error"}}}
  // Create returns the new record and opening happens after act() has
  // cleared busy: openChannel/openCommunity refuse to run while busy, so
  // calling either inside the create callback silently no-oped and left
  // the person on the stale list with no error. A failed create returns
  // undefined (act has already said why) and opens nothing.
  async function createChannelAndOpen(event:SubmitEvent){
    event.preventDefault();
    const created=await act("create",async()=>{const c=await v3.createChannel(title,description);title="";description="";return c});
    if(created)openHash(created.id);
  }
  async function createCommunityAndOpen(event:SubmitEvent){
    event.preventDefault();
    const created=await act("create",async()=>{const c=await v3.createCommunity(title,query||"General",description,{visibility:vis,membershipPolicy:joinPolicy,postingPolicy:postPolicy});title="";query="";description="";return c});
    if(created)openHash(created.id);
  }
  async function openItem(i:Simple){if(busy)return;const current=surfaceRequests.begin();selected=i;posts=[];people=[];cursor=null;more=false;feedNotice="";packResult=null;unavailableMembers=0;detailError="";unavailableCollectionItems=0;await act(i.id,async()=>{try{
    if(view==="feeds"||view==="topics"){const p=view==="feeds"?await v3.feedItems(i.id):await v3.topicItems(i.id);if(!current())return;posts=p.items;cursor=p.nextCursor;more=p.hasMore;feedNotice=feedPageNotice(p)}
    else if(view==="packs"){const d=await v3.starterPack(i.id);if(!current())return;selected=d.pack;people=d.members;unavailableMembers=d.unavailableMembers;packFeeds=d.feeds}
    else if(view==="saved"){const p=await v3.collectionItems(i.id);if(!current())return;posts=p.items;cursor=p.nextCursor;more=p.hasMore;unavailableCollectionItems=p.unavailableItems}
  }catch(e){if(current())detailError=appErrorMessage(e)}},current)}
  const fresh=<T extends {id:string}>(old:T[],next:T[])=>[...old,...next.filter(x=>!old.some(y=>y.id===x.id))];
  // Every cursor page can be continued — no list silently truncates.
  async function loadMore(){if(!cursor)return;const cur=cursor;const current=surfaceRequests.capture();await act("more",async()=>{
    if(channel){const p=await v3.channelMessages(channel.id,cur);if(!current())return;messages=fresh(messages,p.items);cursor=p.nextCursor;more=p.hasMore;p.items.filter(m=>m.media?.kind==="photo").forEach(m=>void showMedia(m.id,m.media!.url))}
    else if(community){const p=await v3.communityPosts(community.id,cur);if(!current())return;posts=fresh(posts,p.items);cursor=p.nextCursor;more=p.hasMore}
    else if(selected&&(view==="feeds"||view==="topics")){const p=view==="feeds"?await v3.feedItems(selected.id,cur):await v3.topicItems(selected.id,cur);if(!current())return;posts=fresh(posts,p.items);cursor=p.nextCursor;more=p.hasMore;feedNotice=feedPageNotice(p)}
    else if(selected&&view==="saved"){const p=await v3.collectionItems(selected.id,cur);if(!current())return;posts=fresh(posts,p.items);cursor=p.nextCursor;more=p.hasMore;unavailableCollectionItems+=p.unavailableItems}
    else if(view==="channels"){const p=await v3.channels(filter,cur);if(!current())return;channels=fresh(channels,p.items);cursor=p.nextCursor;more=p.hasMore}
    else if(view==="communities"){const p=await v3.communities(cur);if(!current())return;communities=fresh(communities,p.items);cursor=p.nextCursor;more=p.hasMore}
    else if(view==="saved"&&!selected){const p=await v3.saves(cur);if(!current())return;posts=fresh(posts,p.items);cursor=p.nextCursor;more=p.hasMore}
    else if(view==="drafts"){const p=await v3.drafts(cur);if(!current())return;drafts=fresh(drafts,p.items);cursor=p.nextCursor;more=p.hasMore}
  },current)}
  async function moreRooms(status:"live"|"scheduled"){if(!rooms)return;const cur=rooms[status].nextCursor;if(!cur)return;const current=surfaceRequests.capture();await act(status,async()=>{const p=await v3.audioRoomsPage(status,cur);if(!current()||!rooms)return;rooms={...rooms,[status]:{...p,items:fresh(rooms[status].items,p.items)}}},current)}
  onMount(load);
  const labels:Record<Surface,[string,string]>={channels:["Channels","Announcements from creators. Follow, react and vote — channels have no replies by design."],communities:["Communities","Real communities, members and posts."],reels:["Reels","Video posts, one player at a time."],saved:["Saved","Your saved posts and collections, once — never duplicated."],drafts:["Drafts","Unfinished posts saved to modula."],feeds:["My Feeds","Built-in and custom feeds from the server."],packs:["My Starter Packs","Starter packs you made. There is no pack discovery on the server yet, so none is invented here."],rooms:["Audio Rooms","Live and scheduled rooms. Joining audio is not in the browser yet."],stories:["Stories","The real stories rail and viewer. Creating stories stays in the app."],creator:["Creator Studio","Real insights from the server. No payments or payouts here."],topics:["Topics","Curated topic feeds from modula."]};
</script>
<section class="v3-surface">
 <header class="v3-head"><p class="eyebrow">modula</p><h2>{channel?.title??community?.name??room?.title??story?.displayName??selected?.title??labels[view][0]}</h2><p>{channel?.description||community?.description||selected?.description||labels[view][1]}</p>
 {#if channel||community||selected||room||story||params.id}<button class="text-link" onclick={()=>go(view)}>← Back to {labels[view][0]}</button>{/if}</header>
 {#if action}<p class="inline-error padded" role="alert">{action}</p>{/if}
 {#if loadState==="loading"}<SectionState kind="loading" rows={5}/>
 {:else if loadState==="error"}<SectionState kind="error" title="{labels[view][0]} did not load" message={error} retry={load}/>
 {:else if channel}
   <div class="v3-toolbar"><span>{channel.followerCount.toLocaleString("en-GB")} followers · {channel.messageCount} posts{#if channel.ownerHandle} · @{channel.ownerHandle}{/if}</span>
   {#if !channel.owned}<button class="button {channel.followed?'secondary':'primary'} small" disabled={!!busy} onclick={()=>act("follow",async()=>{const r=await v3.followChannel(channel!.id,!channel!.followed);channel={...channel!, ...r}})}>{channel.followed?"Following":"Follow"}</button>{/if}</div>
   {#if channel.owned}<details class="v3-create"><summary>Edit channel</summary><form onsubmit={(e)=>{e.preventDefault();void act("edit",async()=>{channel=await v3.updateChannel(channel!,editTitle,editDescription)})}}><label>Title<input bind:value={editTitle} maxlength="80" required/></label><label>Description<textarea bind:value={editDescription} maxlength="280" rows="2"></textarea></label><button class="button primary" disabled={!!busy}>Save</button></form></details>{/if}
   {#if channel.owned}<form class="v3-compose" onsubmit={(e)=>{e.preventDefault();act("post",async()=>{const m=await v3.postChannel(channel!.id,draft);if(pollA.trim()&&pollB.trim()){try{m.poll=await v3.createChannelPoll(channel!.id,m.id,[pollA.trim(),pollB.trim()])}catch(e){action=`Your announcement posted, but its poll did not. ${appErrorMessage(e)}`}}messages=[m,...messages];draft="";pollA="";pollB=""})}}>
     <label>Announcement<textarea bind:value={draft} maxlength="5000" rows="3" required></textarea></label>
     <div class="field-grid"><label>Poll option 1 <small>optional</small><input bind:value={pollA} maxlength="25"/></label><label>Poll option 2<input bind:value={pollB} maxlength="25"/></label></div>
     <button class="button primary" disabled={!draft.trim()||!!busy}>Post announcement</button></form>{/if}
   {#if !messages.length}<SectionState kind="empty" title="Nothing posted yet" message="Announcements will appear here when the owner posts."/>{/if}
   {#each messages as m(m.id)}<article class="channel-message">
     {#if m.text}<p class="channel-text">{m.text}</p>{/if}
     {#if m.media}
       {#if mediaFailed[m.id]}<p class="hub-note">This {m.media.kind} could not be loaded.</p>
       {:else if mediaSrc[m.id]}
         {#if m.media.kind==="photo"}<img class="v3-media" src={mediaSrc[m.id]} alt="" loading="lazy" decoding="async"/>
         {:else if m.media.kind==="video"}<!-- svelte-ignore a11y_media_has_caption --><video class="v3-media" controls src={mediaSrc[m.id]}></video>
         {:else}<audio controls src={mediaSrc[m.id]}></audio>{/if}
       {:else if m.media.kind!=="photo"}<button class="button secondary small" onclick={()=>showMedia(m.id,m.media!.url)}>Load {m.media.kind}</button>{/if}{/if}
     {#if m.poll}<div class="poll">{#if m.poll.question}<strong>{m.poll.question}</strong>{/if}
       {#each m.poll.options as o(o.id)}<button class="poll-option" class:on={m.poll.viewerOptionId===o.id} disabled={m.poll.closed||!!busy||!channelCanEngage(channel)} onclick={()=>act(m.id,async()=>{const p=await v3.voteChannel(channel!.id,m.id,o.id);messages=messages.map(x=>x.id===m.id?{...x,poll:p}:x)})}>
       <span>{o.text}</span><span>{pollPercent(o,m.poll.totalVotes)===null?"":`${pollPercent(o,m.poll.totalVotes)}%`}</span></button>{/each}
       <small>{m.poll.closed?"Poll closed":`Closes ${new Date(m.poll.closesAt).toLocaleString("en-GB")}`}{m.poll.totalVotes!==null?` · ${m.poll.totalVotes} votes`:" · results hidden for now"}{channel.owned?" · owners cannot vote in their own channel":!channel.followed?" · follow to vote":""}</small></div>{/if}
     <footer><small>{relativeTime(m.createdAt)}</small><button class="text-link" aria-pressed={m.viewerReaction==="like"} disabled={!!busy||!channelCanEngage(channel)} title={channel.owned?"Owners cannot react in their own channel":!channel.followed?"Follow to react":""} onclick={()=>act(m.id,async()=>{const r=await v3.reactChannel(channel!.id,m.id,m.viewerReaction==="like"?null:"like");messages=messages.map(x=>x.id===m.id?r:x)})}><Icon name="heart" size={17}/> {m.reactionTotal||""}</button>{#if channel.owned}<button class="text-link" disabled={!!busy} onclick={()=>{if(confirm("Delete this announcement?"))void act(m.id,async()=>{await v3.deleteChannelMessage(channel!.id,m.id);messages=messages.filter(x=>x.id!==m.id)})}}>Delete</button>{/if}</footer>
   </article>{/each}
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more</button></p>{/if}

 {:else if community}
   <div class="v3-toolbar"><span>{community.memberCount.toLocaleString("en-GB")} members · {community.category} · {community.visibility}{#if community.postingPolicy} · {community.postingPolicy==="moderators"?"moderators post":"members post"}{/if}</span>
   {#if community.membership==="pending"}<span class="chip quiet">Requested</span>{/if}
   <button class="button primary small" disabled={!!busy||community.membership==="banned"} onclick={()=>act("join",async()=>{await v3.joinCommunity(community!.id,community!.membership==="none");community=await v3.community(community!.id);tabLoaded={};members=[];events=[];cPolls=[]})}>{community.membership==="active"?"Leave":community.membership==="pending"?"Withdraw request":"Join"}</button></div>
   <div class="text-tabs" role="tablist" aria-label="Community">{#each [["posts","Posts"],["members","Members"],["events","Events"],["polls","Polls"]] as [id,label]}<button role="tab" aria-selected={cTab===id} class:on={cTab===id} onclick={()=>openTab(id)}>{label}</button>{/each}</div>
   {#if tabError&&cTab!=="posts"}<p class="inline-error padded" role="alert">This did not load: {tabError} <button class="text-link" onclick={()=>moreTab(cTab)}>Try again</button></p>{/if}
   {#if cTab==="posts"}
     {#if communityCanPost(community)}<form class="v3-compose" onsubmit={(e)=>{e.preventDefault();void act("cpost",async()=>{const post=await v3.postCommunity(community!.id,draft);posts=[post,...posts];draft=""})}}><label>Post to {community.name}<textarea bind:value={draft} rows="3" maxlength="5000" required></textarea></label><button class="button primary" disabled={!draft.trim()||!!busy}>Post</button></form>
     {:else if communityCanTakePart(community)}<p class="hub-note">Only moderators can post here.</p>{/if}
     {#if !posts.length}<SectionState kind="empty" title="No community posts yet" message="Real posts will live here."/>{/if}
     {#each posts as post(post.id)}<PostRow {post} {api} {myHandle} {onIdentity} onOpen={onPost}/>{/each}
     {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more posts</button></p>{/if}
   {:else if cTab==="members"}
     {#if tabLoaded.members&&!members.length&&!tabError}<SectionState kind="empty" title="No members to show" message="Active members will live here."/>{/if}
     {#each members as m(m.actorId)}<button class="person-row v3-person" onclick={()=>onIdentity(m.identity.handle)}><Avatar identity={m.identity} size={42}/><span><strong>{m.identity.displayName}</strong><small>@{m.identity.handle} · {m.role}</small></span></button>{/each}
   {:else if cTab==="events"}
     {#if tabLoaded.events&&!events.length&&!tabError}<SectionState kind="empty" title="No events" message="Real community events will live here."/>{/if}
     {#each events as e(e.id)}<article class="v3-row"><div><strong>{e.title}</strong>{#if e.description}<p>{e.description}</p>{/if}
       <small>{new Intl.DateTimeFormat("en-GB",{dateStyle:"full",timeStyle:"short",timeZone:e.timezone||undefined}).format(new Date(e.startsAt))} ({e.timezone}) · {e.locationType==="inPerson"?(e.locationName??"in person"):e.locationType==="online"?"online":"place to be announced"}{#if e.capacity} · {e.capacity} places{/if} · {e.goingCount} going · {e.interestedCount} interested{#if e.status==="cancelled"} · cancelled{/if}</small>
       {#if e.onlineUrl&&safeWebUrl(e.onlineUrl)}<small><a href={safeWebUrl(e.onlineUrl)} target="_blank" rel="noopener noreferrer">Event link</a></small>{/if}</div>
       {#if communityCanTakePart(community)&&e.status!=="cancelled"}<span>{#each [["going","Going"],["interested","Interested"]] as [r,label]}<button class="button {e.viewerResponse===r?'primary':'secondary'} small" aria-pressed={e.viewerResponse===r} disabled={!!busy} onclick={()=>act(e.id,async()=>{const u=await v3.respondCommunityEvent(community!.id,e.id,e.viewerResponse===r?null:r as "going"|"interested");events=events.map(x=>x.id===e.id?u:x)})}>{label}</button> {/each}</span>{/if}</article>{/each}
   {:else}
     {#if tabLoaded.polls&&!cPolls.length&&!tabError}<SectionState kind="empty" title="No polls" message="Real community polls will live here."/>{/if}
     {#each cPolls as poll(poll.id)}<article class="channel-message"><div class="poll">{#if poll.question}<strong>{poll.question}</strong>{/if}
       {#each poll.options as o(o.id)}<button class="poll-option" class:on={poll.viewerOptionId===o.id} disabled={poll.closed||!!busy||!communityCanTakePart(community)||(!!poll.viewerOptionId&&!poll.allowVoteChanges)} onclick={()=>act(poll.id,async()=>{const u=await v3.voteCommunityPoll(community!.id,poll.id,o.id);if(u)cPolls=cPolls.map(x=>x.id===poll.id?u:x)})}><span>{o.text}</span><span>{pollPercent(o,poll.totalVotes)===null?"":`${pollPercent(o,poll.totalVotes)}%`}</span></button>{/each}
       <small>{poll.closed?"Poll closed":`Closes ${new Date(poll.closesAt).toLocaleString("en-GB")}`}{poll.totalVotes!==null?` · ${poll.totalVotes} votes`:" · results hidden for now"}{!communityCanTakePart(community)?" · join to vote":poll.viewerOptionId&&!poll.allowVoteChanges?" · your vote cannot be changed":""}</small></div></article>{/each}
   {/if}
   {#if cTab!=="posts"&&tabCursor[cTab]}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={()=>moreTab(cTab)}>Load more {cTab}</button></p>{/if}

 {:else if view==="channels"}
   <div class="text-tabs" role="tablist" aria-label="Channels">{#each [["all","All"],["followed","Following"],["owned","Yours"]] as [id,label]}<button role="tab" aria-selected={filter===id} class:on={filter===id} onclick={()=>{filter=id;load()}}>{label}</button>{/each}</div>
   <details class="v3-create"><summary>Create a channel</summary><form onsubmit={createChannelAndOpen}><label>Title<input bind:value={title} maxlength="80" required/></label><label>Description<textarea bind:value={description} maxlength="280" rows="2"></textarea></label><button class="button primary" disabled={!!busy}>Create</button></form></details>
   {#if !channels.length}<SectionState kind="empty" title="No channels here" message="No invented channels, photos, unread counts or notifications."/>{/if}
   <div class="v3-grid">{#each channels as c(c.id)}<button class="v3-card" onclick={()=>openHash(c.id)}><span class="v3-mark"><Icon name="spark" size={23}/></span><strong>{c.title}</strong><span>{c.description}</span><small>{c.followerCount} followers · {c.messageCount} posts{c.ownerHandle?` · @${c.ownerHandle}`:""}</small></button>{/each}</div>
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more channels</button></p>{/if}

 {:else if view==="communities"}
   <details class="v3-create"><summary>Create a community</summary><form onsubmit={createCommunityAndOpen}><label>Name<input bind:value={title} maxlength="120" required/></label><label>Category<input bind:value={query} maxlength="80" placeholder="General"/></label><label>Description<textarea bind:value={description} rows="2"></textarea></label>
   <div class="field-grid"><label>Visibility<select bind:value={vis}><option value="public">Public</option><option value="private">Private</option></select></label><label>Joining<select bind:value={joinPolicy}><option value="open">Anyone can join</option><option value="approval">Approval needed</option></select></label><label>Posting<select bind:value={postPolicy}><option value="members">Members</option><option value="moderators">Moderators only</option></select></label></div>
   <button class="button primary" disabled={!!busy}>Create</button></form></details>
   {#if !communities.length}<SectionState kind="empty" title="No communities yet" message="When communities exist, they will be here."/>{/if}
   <div class="v3-grid">{#each communities as c(c.id)}<button class="v3-card" onclick={()=>openHash(c.id)}><span class="v3-mark"><Icon name="identity" size={23}/></span><strong>{c.name}</strong><span>{c.description}</span><small>{c.memberCount} members · {c.category}</small></button>{/each}</div>
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more communities</button></p>{/if}

 {:else if view==="reels"}
   {#if !params.id}<div class="text-tabs" role="tablist" aria-label="Reels">{#each [["forYou","For you"],["following","Following"]] as [id,label]}<button role="tab" aria-selected={reelScope===id} class:on={reelScope===id} onclick={()=>{reelScope=id as "forYou"|"following";void load()}}>{label}</button>{/each}</div>{/if}
   {#if !reels.length}<SectionState kind="empty" title="No reels yet" message="Real video posts will appear here."/>
   {:else}<div class="reel-layout"><nav aria-label="Reels">{#each reels as r(r.id)}<button class:on={selectedReel===r.id} onclick={()=>{selectedReel=r.id}}><Avatar identity={r.author} size={36}/><span><strong>{r.author.displayName}</strong><small>{r.caption||"Video post"}</small></span></button>{/each}</nav>
   <div>{#each reels.filter(r=>r.id===selectedReel) as r(r.id)}{#if !params.id}<button class="text-link" onclick={()=>openHash(r.id)}>Open this reel</button>{/if}{#if r.post}<PostRow post={r.post} {api} {myHandle} {onIdentity} onOpen={onPost}/>{:else}<SectionState kind="empty" title="Video unavailable" message="The server listed this reel without its post, so nothing is faked."/>{/if}{/each}</div></div>{/if}

 {:else if view==="drafts"}
   <form class="v3-compose" onsubmit={(e)=>{e.preventDefault();act("draft",async()=>{await v3.saveDraft(draft);draft="";await load()})}}><label>New draft<textarea bind:value={draft} rows="3" maxlength="5000" required></textarea></label><button class="button primary">Save draft</button></form>
   {#if !drafts.length}<SectionState kind="empty" title="No drafts" message="Saved drafts will live here."/>{/if}
   {#each drafts as d(d.id)}<article class="v3-row"><div><p>{d.text||"Empty draft"}</p><small>{d.state} · {d.audience} · {relativeTime(d.updatedAt)}</small></div><span>{#if d.state==="editing"}<button class="button secondary small" disabled={!!busy} onclick={()=>go("compose",{draftId:d.id})}>Open</button> {/if}<button class="button primary small" disabled={!!busy||d.state!=="editing"} onclick={()=>act(d.id,async()=>{await v3.publishDraft(d);await load()})}>Publish</button> <button class="button secondary small" disabled={!!busy} onclick={()=>act(d.id,async()=>{await v3.deleteDraft(d);drafts=drafts.filter(x=>x.id!==d.id)})}>Delete</button></span></article>{/each}
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more drafts</button></p>{/if}

 {:else if view==="stories"}
   {#if story}
     <p class="hub-note">{story.handle?`@${story.handle} · `:""}{story.visibility} · until {new Date(story.expiresAt).toLocaleString("en-GB")}</p>
     {#if !story.items.length}<SectionState kind="empty" title="Nothing in this story" message="The server returned no items."/>{/if}
     {#each story.items as i(i.itemId)}<article class="channel-message">
       {#if i.status!=="ready"}<p class="hub-note">This story is {i.status}.</p>
       {:else if mediaFailed[i.itemId]}<p class="hub-note">This story could not be loaded.</p>
       {:else if mediaSrc[i.itemId]}
         {#if i.mediaKind==="video"}<!-- svelte-ignore a11y_media_has_caption --><video class="v3-media" controls src={mediaSrc[i.itemId]}></video>
         {:else}<img class="v3-media" src={mediaSrc[i.itemId]} alt={i.caption??""} decoding="async"/>{/if}
       {:else if i.mediaUrl}<button class="button secondary small" onclick={()=>showMedia(i.itemId,i.mediaUrl!,()=>{if(story&&!story.isOwner&&!i.viewed)void v3.markStoryViewed(i.itemId).catch(()=>{})})}>Load {i.mediaKind}</button>
       {:else}<p class="hub-note">No media was returned for this story.</p>{/if}
       {#if i.caption}<p class="channel-text">{i.caption}</p>{/if}
       <small>{relativeTime(i.createdAt)}{i.viewed?" · seen":""}</small></article>{/each}
   {:else}
     {#if !stories.length}<SectionState kind="empty" title="No stories right now" message="The rail is empty, honestly."/>{/if}
     <div class="v3-grid">{#each stories as st(st.id)}<button class="v3-card" onclick={()=>openHash(st.id)}><strong>{st.title}</strong><small>{st.handle?`@${st.handle} · `:""}{storyRingLabel(st)} · {st.itemCount} {st.itemCount===1?"story":"stories"}</small></button>{/each}</div>
   {/if}
 {:else if view==="rooms"}
   {#if !rooms?.enabled}<SectionState kind="empty" title="Audio Rooms are not available" message="The server says audio rooms are switched off right now."/>
   {:else if room}
     <article class="v3-row"><div>{#if room.description}<p>{room.description}</p>{/if}
     <small>{room.status}{room.hostHandle?` · hosted by @${room.hostHandle}`:""} · {room.speakerCount} speaking · {room.listenerCount} listening{#if room.scheduledAt} · {new Date(room.scheduledAt).toLocaleString("en-GB")}{/if}{#if room.recordingEnabled} · recording enabled{/if}</small>
     {#if room.speakers.length}<p>Speakers: {room.speakers.map(x=>x.handle?`@${x.handle}`:x.displayName).join(", ")}</p>{/if}
     <p class="hub-note">Joining audio is not in the browser yet — this is the real room, read only.</p></div></article>
   {:else}
     {#each [["live","Live now",rooms.live,rooms.liveError],["scheduled","Scheduled",rooms.scheduled,rooms.scheduledError]] as [status,label,roomPage,roomError]}
       <h3 class="section-title">{label}</h3>
       {#if roomError}<p class="inline-error padded" role="alert">{label} rooms did not load: {appErrorMessage(roomError)}</p>
       {:else if !(roomPage as typeof rooms.live).items.length}<p class="hub-note">No {status} rooms right now.</p>
       {:else}<div class="v3-grid">{#each (roomPage as typeof rooms.live).items as r(r.id)}<button class="v3-card" onclick={()=>openHash(r.id)}><strong>{r.title}</strong><span>{r.description}</span><small>{r.status}{r.hostHandle?` · @${r.hostHandle}`:""} · {r.speakerCount} speaking · {r.listenerCount} listening{#if r.scheduledAt} · {new Date(r.scheduledAt).toLocaleString("en-GB")}{/if}</small><small>Joining audio is not in the browser yet.</small></button>{/each}</div>{/if}
       {#if (roomPage as typeof rooms.live).nextCursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={()=>moreRooms(status as "live"|"scheduled")}>Load more {status} rooms</button></p>{/if}
     {/each}
   {/if}
 {:else if view==="creator"}
   <div class="text-tabs" role="tablist" aria-label="Insights range">{#each [7,28,90] as d}<button role="tab" aria-selected={creatorDays===d} class:on={creatorDays===d} onclick={()=>{creatorDays=d;void load()}}>{d} days</button>{/each}</div>
   {#if creator}
     <div class="v3-grid">
       {#each [["likes","Likes"],["reactions","Reactions"],["comments","Comments"],["shares","Shares"],["saves","Saves"],["newFollowers","New followers"],["posts","Posts"],["storyViews","Story views"],["postViews","Post views"],["profileViews","Identity views"],["reach","Reach"],["followers","Followers"]] as [k,label]}
         <article class="v3-card">
           {#if (CREATOR_VIEW_KEYS as readonly string[]).includes(k)&&!creator.viewTrackingSince}
             <strong class="v3-number">Not tracked yet</strong>
           {:else}<strong class="v3-number">{creator.totals[k].toLocaleString("en-GB")}</strong>{/if}
           <small>{label}{k==="followers"?" · all time":` · last ${creator.days} days`}</small>
         </article>
       {/each}
     </div>
     <p class="hub-note">
       {#if creator.viewTrackingSince}Views and reach are only recorded since {creator.viewTrackingSince}; days before that were never tracked, not zero.
       {:else}No view has been recorded yet, so view figures are not tracked rather than zero.{/if}
       {#if creator.notTracked.includes("impressions")} Impressions are not tracked at all — never estimated.{/if}
     </p>
     {#if creator.topPosts.length}<h3 class="section-title">Top posts</h3>
       {#each creator.topPosts as t(t.postId)}<article class="v3-row"><div><p>{t.excerpt||t.kind}</p>{#if t.postId}<button class="text-link" onclick={()=>onPost(t.postId)}>Open post</button>{/if}<small>{t.likes} likes · {t.reactions} reactions · {t.replies} replies · {t.reposts} reposts · {t.shares} shares · {t.saves} saves{#if creator.viewTrackingSince} · {t.views} views{/if}</small></div></article>{/each}
     {/if}
   {:else}<SectionState kind="empty" title="No insights yet" message="The server returned no creator figures."/>{/if}
 {:else}
   {#if view==="saved"&&collectionsError}<p class="inline-error padded" role="alert">Collections did not load: {collectionsError} Your saved posts below are still real.</p>{/if}
   {#if view==="saved"&&items.length&&!selected}<h3 class="section-title">Collections</h3><div class="chip-row padded-row">{#each items as i(i.id)}<button class="chip" onclick={()=>openHash(i.id)}>{i.title} · {i.count??0}</button>{/each}</div>{#if collectionsMore}<p class="hub-note">Showing your first 50 collections.</p>{/if}{/if}
   {#if view!=="saved"&&!selected}<label class="search-field v3-search"><Icon name="search" size={18}/><span class="visually-hidden">Search loaded</span><input type="search" bind:value={query} placeholder="Search what loaded"/></label>
   {#if !shownItems.length}<SectionState kind="empty" title="Nothing here yet" message="Only real server results are shown."/>{/if}
   <div class="v3-grid">{#each shownItems as i(i.id)}<article class="v3-card"><button class="v3-card-main" onclick={()=>openHash(i.id)}><strong>{i.title}</strong><span>{i.description}</span><small>{i.meta}{i.count!==null?` · ${i.count.toLocaleString("en-GB")}`:""}</small></button>
     {#if view==="feeds"}<button class="text-link" onclick={()=>act(i.id,async()=>{await v3.pinFeed(i.id,!i.pinned);items=items.map(x=>x.id===i.id?{...x,pinned:!x.pinned}:x)})}>{i.pinned?"Unpin":"Pin"}</button>
     <button class="text-link" aria-pressed={i.liked} onclick={()=>act(i.id,async()=>{const r=await v3.likeFeed(i.id,!i.liked);items=items.map(x=>x.id===i.id?{...x,...r}:x)})}>{i.liked?"Liked":"Like"}{i.likeCount?` · ${i.likeCount}`:""}</button>
     {#if i.followerCount!==null}<button class="text-link" onclick={()=>act(i.id,async()=>{const r=await v3.followFeed(i.id,!i.followed);items=items.map(x=>x.id===i.id?{...x,...r}:x)})}>{i.followed?"Following":"Follow"} · {i.followerCount}</button>{/if}{/if}</article>{/each}</div>{/if}
   {#if selected&&view==="packs"}
     <p class="hub-note">{selected.followed?"You already follow this pack. Applying it again only follows anyone new.":"You do not follow this pack yet."}</p>
     <button class="button primary" disabled={!!busy} onclick={()=>act("pack",async()=>{packResult=await v3.followStarterPack(selected!.id);selected={...selected!,followed:packResult.followed}})}>{selected.followed?"Apply this pack again":"Follow this pack"}</button>
     {#if packResult}<p class="hub-note" role="status">Followed {packResult.summary.followed} · {packResult.summary.pending} requested · {packResult.summary.alreadyFollowing} already following · {packResult.summary.skipped} skipped · {packResult.summary.feedsFollowed} feeds followed · {packResult.followerCount} pack followers.</p>{/if}
     {#if unavailableMembers}<p class="hub-note">{unavailableMembers} member{unavailableMembers===1?"":"s"} cannot be shown to you.</p>{/if}
     {#if packFeeds.length}<h3 class="section-title">Feeds in this pack</h3><div class="v3-grid">{#each packFeeds as f(f.id)}<article class="v3-card"><strong>{f.title}</strong><span>{f.description}</span><small>{f.meta}</small></article>{/each}</div>{/if}
     {#each people as p(p.id||p.handle)}<button class="person-row v3-person" onclick={()=>onIdentity(p.handle)}><Avatar identity={p} size={42}/><span><strong>{p.displayName}</strong><small>@{p.handle}</small></span></button>{/each}
     {#if !people.length&&!unavailableMembers&&!detailError&&!busy}<SectionState kind="empty" title="Nobody in this pack" message="This pack has no members yet."/>{/if}
   {/if}
   {#if detailError}<p class="inline-error padded" role="alert">This did not load: {detailError}</p>{/if}
   {#if view==="saved"&&selected&&unavailableCollectionItems}<p class="hub-note padded" role="status">{unavailableCollectionItems} saved item{unavailableCollectionItems===1?"":"s"} in this collection cannot be shown to you.</p>{/if}
   {#if selected&&(view==="feeds"||view==="topics")}<p class="hub-note padded">{selected.meta}{#if selected.tags.length} · {selected.tags.map(t=>`#${t}`).join(" ")}{/if}{#if view==="feeds"} · {selected.likeCount} likes{#if selected.followerCount!==null} · {selected.followerCount} followers{/if}{/if}</p>
     {#if view==="feeds"}<p class="padded-row"><button class="text-link" aria-pressed={selected.liked} disabled={!!busy} onclick={()=>act("flike",async()=>{const r=await v3.likeFeed(selected!.id,!selected!.liked);selected={...selected!, ...r}})}>{selected.liked?"Liked":"Like this feed"}</button>
     {#if selected.followerCount!==null} <button class="text-link" disabled={!!busy} onclick={()=>act("ffollow",async()=>{const r=await v3.followFeed(selected!.id,!selected!.followed);selected={...selected!, ...r}})}>{selected.followed?"Following":"Follow this feed"}</button>{/if}
     <button class="text-link" disabled={!!busy} onclick={()=>act("fpin",async()=>{await v3.pinFeed(selected!.id,!selected!.pinned);selected={...selected!,pinned:!selected!.pinned}})}>{selected.pinned?"Unpin":"Pin"}</button></p>{/if}{/if}
   {#if feedNotice}<p class="hub-note padded" role="status">{feedNotice}</p>{/if}
   {#if view!=="packs"}
     {#if posts.length}{#each posts as post(post.id)}<PostRow {post} {api} {myHandle} {onIdentity} onOpen={onPost}/>{/each}
     {:else if (view==="saved"||selected)&&!feedNotice&&!detailError&&!busy&&!unavailableCollectionItems}<SectionState kind="empty" title="No posts here" message="Nothing real is in this list yet."/>{/if}
     {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more</button></p>{/if}
   {/if}
 {/if}
</section>
