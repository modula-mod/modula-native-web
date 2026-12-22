<script lang="ts">
  import { onMount } from "svelte";
  import Avatar from "./Avatar.svelte"; import Mail from "./Mail.svelte"; import Icon from "./Icon.svelte"; import PostRow from "./PostRow.svelte"; import SectionState from "./SectionState.svelte"; import StoryViewer from "./StoryViewer.svelte";
  import { appErrorMessage, relativeTime, safeWebUrl, type AppApi, type Identity, type Post } from "./api";
  import { audioRoomJoinState, channelCanEngage, feedPageNotice, pollPercent, roomListedParticipants, storyRingLabel, CREATOR_VIEW_KEYS, type AudioRoom, type AudioRooms, type Channel, type ChannelMessage, type Community, type CreatorInsights, type Draft, type Reel, type Simple, type StarterPackFollow, type StoryRailEntry, type V3Api } from "./v3";
  import { createRequestSequencer } from "./requests";
  export type Surface="channels"|"communities"|"reels"|"saved"|"drafts"|"feeds"|"packs"|"rooms"|"stories"|"creator"|"topics"|"mail";
  let {view,api,v3,myHandle,onIdentity,go}:{view:Surface;api:AppApi;v3:V3Api;myHandle:string;onIdentity:(h:string)=>void;go:(v:string)=>void}=$props();
  let loadState = $state<"loading"|"ready"|"error">("loading");
  let error = $state(""); let action = $state(""); let busy = $state("");
  let channels = $state<Channel[]>([]); let channel = $state<Channel|null>(null);
  let messages = $state<ChannelMessage[]>([]); let filter = $state("all");
  let cursor = $state<string|null>(null); let more = $state(false);
  let communities = $state<Community[]>([]); let community = $state<Community|null>(null);
  let posts = $state<Post[]>([]); let items = $state<Simple[]>([]);
  let drafts = $state<Draft[]>([]); let reels = $state<Reel[]>([]); let selectedReel = $state("");
  let people = $state<Identity[]>([]); let rooms = $state<AudioRooms|null>(null); let selectedRoom = $state<AudioRoom|null>(null);
  let collectionsError = $state(""); let collectionsMore = $state(false); let feedNotice = $state("");
  let detailError = $state(""); let unavailableCollectionItems = $state(0);
  // One generation per load/open of this surface; load-more captures the
  // generation that produced its cursor, so a slow page can never land
  // under a collection or list the person has already left.
  const surfaceRequests = createRequestSequencer();
  let packResult = $state<StarterPackFollow|null>(null); let unavailableMembers = $state(0);
  let creator = $state<CreatorInsights|null>(null);
  let stories = $state<StoryRailEntry[]>([]); let storyIndex = $state<number|null>(null);
  let title = $state(""); let description = $state(""); let draft = $state("");
  let pollA = $state(""); let pollB = $state(""); let selected = $state<Simple|null>(null); let query = $state("");
  const shownItems=$derived(items.filter(i=>!query||`${i.title} ${i.description} ${i.meta}`.toLowerCase().includes(query.toLowerCase())));
  async function load(){const current=surfaceRequests.begin();loadState="loading";error="";channel=null;community=null;selected=null;selectedRoom=null;posts=[];cursor=null;more=false;feedNotice="";packResult=null;collectionsError="";detailError="";unavailableCollectionItems=0;try{
    if(view==="channels"){const p=await v3.channels(filter);if(!current())return;channels=p.items;cursor=p.nextCursor;more=p.hasMore}
    else if(view==="communities"){const p=await v3.communities();if(!current())return;communities=p.items;cursor=p.nextCursor;more=p.hasMore}
    else if(view==="reels"){const r=await v3.reels();if(!current())return;reels=r;selectedReel=reels[0]?.id??""}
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
    else if(view==="stories"){const r=await v3.stories();if(!current())return;stories=r;storyIndex=null}
    else if(view==="creator"){const r=await v3.creator();if(!current())return;creator=r}
    if(current())loadState="ready"}catch(e){if(current()){error=appErrorMessage(e);loadState="error"}}}
  // A stale generation neither assigns nor reports its error; a current
  // load-more failure leaves the items and cursor untouched, so the same
  // page can simply be retried — never a false empty list.
  async function act<T>(key:string,fn:()=>Promise<T>,current?:()=>boolean):Promise<T|undefined>{if(busy)return undefined;busy=key;action="";try{return await fn()}catch(e){if(!current||current())action=appErrorMessage(e);return undefined}finally{if(busy===key)busy=""}}
  async function openChannel(c:Channel){if(busy)return;const current=surfaceRequests.begin();channel=c;cursor=null;more=false;detailError="";loadState="loading";try{const d=await v3.channel(c.id);if(!current())return;channel=d;const p=await v3.channelMessages(c.id);if(!current())return;messages=p.items;cursor=p.nextCursor;more=p.hasMore;loadState="ready"}catch(e){if(current()){error=appErrorMessage(e);loadState="error"}}}
  async function openCommunity(c:Community){if(busy)return;const current=surfaceRequests.begin();community=c;cursor=null;more=false;detailError="";loadState="loading";try{const d=await v3.community(c.id);if(!current())return;community=d;const p=await v3.communityPosts(c.id);if(!current())return;posts=p.items;cursor=p.nextCursor;more=p.hasMore;loadState="ready"}catch(e){if(current()){error=appErrorMessage(e);loadState="error"}}}
  // Create returns the new record and opening happens after act() has
  // cleared busy: openChannel/openCommunity refuse to run while busy, so
  // calling either inside the create callback silently no-oped and left
  // the person on the stale list with no error. A failed create returns
  // undefined (act has already said why) and opens nothing.
  async function createChannelAndOpen(event:SubmitEvent){
    event.preventDefault();
    const created=await act("create",async()=>{const c=await v3.createChannel(title,description);title="";description="";return c});
    if(created)await openChannel(created);
  }
  async function createCommunityAndOpen(event:SubmitEvent){
    event.preventDefault();
    const created=await act("create",async()=>{const c=await v3.createCommunity(title,query||"General",description);title="";query="";description="";return c});
    if(created)await openCommunity(created);
  }
  async function openItem(i:Simple){if(busy)return;const current=surfaceRequests.begin();selected=i;posts=[];people=[];cursor=null;more=false;feedNotice="";packResult=null;unavailableMembers=0;detailError="";unavailableCollectionItems=0;await act(i.id,async()=>{try{
    if(view==="feeds"||view==="topics"){const p=view==="feeds"?await v3.feedItems(i.id):await v3.topicItems(i.id);if(!current())return;posts=p.items;cursor=p.nextCursor;more=p.hasMore;feedNotice=feedPageNotice(p)}
    else if(view==="packs"){const d=await v3.starterPack(i.id);if(!current())return;selected=d.pack;people=d.members;unavailableMembers=d.unavailableMembers}
    else if(view==="saved"){const p=await v3.collectionItems(i.id);if(!current())return;posts=p.items;cursor=p.nextCursor;more=p.hasMore;unavailableCollectionItems=p.unavailableItems}
  }catch(e){if(current())detailError=appErrorMessage(e)}},current)}
  const fresh=<T extends {id:string}>(old:T[],next:T[])=>[...old,...next.filter(x=>!old.some(y=>y.id===x.id))];
  // Every cursor page can be continued — no list silently truncates.
  async function loadMore(){if(!cursor)return;const cur=cursor;const current=surfaceRequests.capture();await act("more",async()=>{
    if(channel){const p=await v3.channelMessages(channel.id,cur);if(!current())return;messages=fresh(messages,p.items);cursor=p.nextCursor;more=p.hasMore}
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
  const labels:Record<Surface,[string,string]>={channels:["Channels","Announcements from creators. Follow, react and vote — channels have no replies by design."],communities:["Communities","Real communities, members and posts."],reels:["Reels","Video posts, one player at a time."],saved:["Saved","Your saved posts and collections, once — never duplicated."],drafts:["Drafts","Unfinished posts saved to modula."],feeds:["My Feeds","Built-in and custom feeds from the server."],packs:["My Starter Packs","Starter packs you made. There is no pack discovery on the server yet, so none is invented here."],rooms:["Audio Rooms","Live and scheduled rooms. Joining audio is not in the browser yet."],stories:["Stories","The real stories rail. Open a story to step through the rail — the rail returns no playable media for the web yet, and the viewer says so instead of faking playback."],creator:["Creator Studio","Real insights for the last 28 days. No payments or payouts here."],topics:["Topics","Curated topic feeds from modula."],mail:["In-Mail","Your real modula mail, read-only on the web. Writing and replies stay in the app for now."]};
</script>
<section class="v3-surface">
 <header class="v3-head"><p class="eyebrow">modula</p><h2>{channel?.title??community?.name??selected?.title??labels[view][0]}</h2><p>{channel?.description||community?.description||selected?.description||labels[view][1]}</p>
 {#if channel||community||selected}<button class="text-link" onclick={load}>← Back to {labels[view][0]}</button>{/if}</header>
 {#if action}<p class="inline-error padded" role="alert">{action}</p>{/if}
 {#if loadState==="loading"}<SectionState kind="loading" rows={5}/>
 {:else if loadState==="error"}<SectionState kind="error" title="{labels[view][0]} did not load" message={error} retry={load}/>
 {:else if channel}
   <div class="v3-toolbar"><span>{channel.followerCount.toLocaleString("en-GB")} followers · {channel.messageCount} posts{#if channel.ownerHandle} · @{channel.ownerHandle}{/if}</span>
   {#if !channel.owned}<button class="button {channel.followed?'secondary':'primary'} small" disabled={!!busy} onclick={()=>act("follow",async()=>{const r=await v3.followChannel(channel!.id,!channel!.followed);channel={...channel!, ...r}})}>{channel.followed?"Following":"Follow"}</button>{/if}</div>
   {#if channel.owned}<form class="v3-compose" onsubmit={(e)=>{e.preventDefault();act("post",async()=>{const m=await v3.postChannel(channel!.id,draft);if(pollA.trim()&&pollB.trim()){try{m.poll=await v3.createChannelPoll(channel!.id,m.id,[pollA.trim(),pollB.trim()])}catch(e){action=`Your announcement posted, but its poll did not. ${appErrorMessage(e)}`}}messages=[m,...messages];draft="";pollA="";pollB=""})}}>
     <label>Announcement<textarea bind:value={draft} maxlength="5000" rows="3" required></textarea></label>
     <div class="field-grid"><label>Poll option 1 <small>optional</small><input bind:value={pollA} maxlength="25"/></label><label>Poll option 2<input bind:value={pollB} maxlength="25"/></label></div>
     <button class="button primary" disabled={!draft.trim()||!!busy}>Post announcement</button></form>{/if}
   {#if !messages.length}<SectionState kind="empty" title="Nothing posted yet" message="Announcements will appear here when the owner posts."/>{/if}
   {#each messages as m(m.id)}<article class="channel-message">
     {#if m.text}<p class="channel-text">{m.text}</p>{/if}
     {#if m.media && safeWebUrl(m.media.url)}
       {#if m.media.kind==="photo"}<img class="v3-media" src={safeWebUrl(m.media.url)} alt="" loading="lazy" decoding="async"/>
       {:else if m.media.kind==="video"}<!-- svelte-ignore a11y_media_has_caption --><video class="v3-media" controls preload="none" src={safeWebUrl(m.media.url)}></video>
       {:else}<audio controls preload="none" src={safeWebUrl(m.media.url)}></audio>{/if}{/if}
     {#if m.poll}<div class="poll">{#if m.poll.question}<strong>{m.poll.question}</strong>{/if}
       {#each m.poll.options as o(o.id)}<button class="poll-option" class:on={m.poll.viewerOptionId===o.id} disabled={m.poll.closed||!!busy||!channelCanEngage(channel)} onclick={()=>act(m.id,async()=>{const p=await v3.voteChannel(channel!.id,m.id,o.id);messages=messages.map(x=>x.id===m.id?{...x,poll:p}:x)})}>
       <span>{o.text}</span><span>{pollPercent(o,m.poll.totalVotes)===null?"":`${pollPercent(o,m.poll.totalVotes)}%`}</span></button>{/each}
       <small>{m.poll.closed?"Poll closed":`Closes ${new Date(m.poll.closesAt).toLocaleString("en-GB")}`}{m.poll.totalVotes!==null?` · ${m.poll.totalVotes} votes`:" · results hidden for now"}{channel.owned?" · owners cannot vote in their own channel":!channel.followed?" · follow to vote":""}</small></div>{/if}
     <footer><small>{relativeTime(m.createdAt)}</small><button class="text-link" aria-pressed={m.viewerReaction==="like"} disabled={!!busy||!channelCanEngage(channel)} title={channel.owned?"Owners cannot react in their own channel":!channel.followed?"Follow to react":""} onclick={()=>act(m.id,async()=>{const r=await v3.reactChannel(channel!.id,m.id,m.viewerReaction==="like"?null:"like");messages=messages.map(x=>x.id===m.id?r:x)})}><Icon name="heart" size={17}/> {m.reactionTotal||""}</button></footer>
   </article>{/each}
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more</button></p>{/if}

 {:else if community}
   <div class="v3-toolbar"><span>{community.memberCount.toLocaleString("en-GB")} members · {community.category} · {community.visibility}</span>
   {#if community.membership==="pending"}<span class="chip quiet">Requested</span>{/if}
   <button class="button primary small" disabled={!!busy||community.membership==="banned"} onclick={()=>act("join",async()=>{await v3.joinCommunity(community!.id,community!.membership==="none");community=await v3.community(community!.id)})}>{community.membership==="active"?"Leave":community.membership==="pending"?"Withdraw request":"Join"}</button></div>
   {#if !posts.length}<SectionState kind="empty" title="No community posts yet" message="Real posts will live here."/>{/if}
   {#each posts as post(post.id)}<PostRow {post} {api} {myHandle} {onIdentity}/>{/each}
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more posts</button></p>{/if}

 {:else if view==="channels"}
   <div class="text-tabs" role="tablist" aria-label="Channels">{#each [["all","All"],["followed","Following"],["owned","Yours"]] as [id,label]}<button role="tab" aria-selected={filter===id} class:on={filter===id} onclick={()=>{filter=id;load()}}>{label}</button>{/each}</div>
   <details class="v3-create"><summary>Create a channel</summary><form onsubmit={createChannelAndOpen}><label>Title<input bind:value={title} maxlength="80" required/></label><label>Description<textarea bind:value={description} maxlength="280" rows="2"></textarea></label><button class="button primary" disabled={!!busy}>Create</button></form></details>
   {#if !channels.length}<SectionState kind="empty" title="No channels here" message="No invented channels, photos, unread counts or notifications."/>{/if}
   <div class="v3-grid">{#each channels as c(c.id)}<button class="v3-card" onclick={()=>openChannel(c)}><span class="v3-mark"><Icon name="spark" size={23}/></span><strong>{c.title}</strong><span>{c.description}</span><small>{c.followerCount} followers · {c.messageCount} posts{c.ownerHandle?` · @${c.ownerHandle}`:""}</small></button>{/each}</div>
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more channels</button></p>{/if}

 {:else if view==="communities"}
   <details class="v3-create"><summary>Create a community</summary><form onsubmit={createCommunityAndOpen}><label>Name<input bind:value={title} maxlength="120" required/></label><label>Category<input bind:value={query} maxlength="80" placeholder="General"/></label><label>Description<textarea bind:value={description} rows="2"></textarea></label><button class="button primary" disabled={!!busy}>Create</button></form></details>
   {#if !communities.length}<SectionState kind="empty" title="No communities yet" message="When communities exist, they will be here."/>{/if}
   <div class="v3-grid">{#each communities as c(c.id)}<button class="v3-card" onclick={()=>openCommunity(c)}><span class="v3-mark"><Icon name="identity" size={23}/></span><strong>{c.name}</strong><span>{c.description}</span><small>{c.memberCount} members · {c.category}</small></button>{/each}</div>
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more communities</button></p>{/if}

 {:else if view==="reels"}
   {#if !reels.length}<SectionState kind="empty" title="No reels yet" message="Real video posts will appear here."/>
   {:else}<div class="reel-layout"><nav aria-label="Reels">{#each reels as r(r.id)}<button class:on={selectedReel===r.id} onclick={()=>selectedReel=r.id}><Avatar identity={r.author} size={36}/><span><strong>{r.author.displayName}</strong><small>{r.caption||"Video post"}</small></span></button>{/each}</nav>
   <div>{#each reels.filter(r=>r.id===selectedReel) as r(r.id)}{#if r.post}<PostRow post={r.post} {api} {myHandle} {onIdentity}/>{:else}<SectionState kind="empty" title="Video unavailable" message="The server listed this reel without its post, so nothing is faked."/>{/if}{/each}</div></div>{/if}

 {:else if view==="drafts"}
   <form class="v3-compose" onsubmit={(e)=>{e.preventDefault();act("draft",async()=>{await v3.saveDraft(draft);draft="";await load()})}}><label>New draft<textarea bind:value={draft} rows="3" maxlength="5000" required></textarea></label><button class="button primary">Save draft</button></form>
   {#if !drafts.length}<SectionState kind="empty" title="No drafts" message="Saved drafts will live here."/>{/if}
   {#each drafts as d(d.id)}<article class="v3-row"><div><p>{d.text||"Empty draft"}</p><small>{d.state} · {d.audience} · {relativeTime(d.updatedAt)}</small></div><span><button class="button primary small" disabled={!!busy||d.state!=="editing"} onclick={()=>act(d.id,async()=>{await v3.publishDraft(d);await load()})}>Publish</button> <button class="button secondary small" disabled={!!busy} onclick={()=>act(d.id,async()=>{await v3.deleteDraft(d);drafts=drafts.filter(x=>x.id!==d.id)})}>Delete</button></span></article>{/each}
   {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more drafts</button></p>{/if}

 {:else if view==="stories"}
   {#if !stories.length}<SectionState kind="empty" title="No stories right now" message="The rail is empty, honestly."/>{/if}
   {#if storyIndex!==null&&stories.length}<StoryViewer entries={stories} index={storyIndex} onclose={()=>storyIndex=null} onnavigate={(i)=>storyIndex=i}/>{/if}
   <div class="v3-grid">{#each stories as st, i(st.id)}<button class="v3-card" onclick={()=>storyIndex=i}><strong>{st.title}</strong><small>{st.handle?`@${st.handle} · `:""}{storyRingLabel(st)} · {st.itemCount} {st.itemCount===1?"story":"stories"}</small><span>Open</span></button>{/each}</div>
 {:else if view==="rooms"}
   {#if selectedRoom && rooms}
     <button class="text-link" onclick={()=>selectedRoom=null}>← Back to Audio Rooms</button>
     <article class="v3-card"><strong>{selectedRoom.title}</strong>
       {#if selectedRoom.description}<span>{selectedRoom.description}</span>{/if}
       <small>{selectedRoom.status}{selectedRoom.hostHandle?` · hosted by ${selectedRoom.hostName||selectedRoom.hostHandle} (@${selectedRoom.hostHandle})`:""}</small>
       <small>{selectedRoom.speakerCount} speaking · {selectedRoom.listenerCount} listening</small>
       {#if selectedRoom.scheduledAt}<small>Scheduled for {new Date(selectedRoom.scheduledAt).toLocaleString("en-GB")}</small>{/if}
       {#if selectedRoom.startedAt}<small>Started {new Date(selectedRoom.startedAt).toLocaleString("en-GB")}</small>{/if}
       {#if selectedRoom.endedAt}<small>Ended {new Date(selectedRoom.endedAt).toLocaleString("en-GB")}</small>{/if}
       <small>{selectedRoom.recordingEnabled?"This room has recording switched on.":"Recording is not switched on for this room."}</small>
       {#if selectedRoom.viewerRole}<small>Your role in this room: {selectedRoom.viewerRole}</small>{/if}
       <small>At most {rooms.capabilities.maxSpeakers} speakers and {rooms.capabilities.maxCoHosts} co-hosts per room{rooms.capabilities.recording?", and the server allows recording":", and the server does not allow recording"}.</small>
     </article>
     <h3 class="section-title">People listed in this room</h3>
     {#if roomListedParticipants(selectedRoom).length}
       {#each roomListedParticipants(selectedRoom) as person(person.id||person.handle)}<article class="v3-row"><div><p>{person.displayName||(person.handle?`@${person.handle}`:"A participant")}</p><small>{person.role||"participant"}{person.state?` · ${person.state}`:""}{person.handRaised?" · hand raised":""}{person.mutedByHost?" · muted by the host":""}</small></div>{#if person.handle}<button class="text-link" onclick={()=>onIdentity(person.handle)}>View identity</button>{/if}</article>{/each}
       <p class="hub-note">These are the people the server lists for this room. Its counts above can include people it does not list, so this is not claimed to be everyone in the room.</p>
     {:else}<SectionState kind="empty" title="No participants are listed" message="The server returned this room's speaker and listener counts, but did not list any participants for it."/>{/if}
     <SectionState kind="empty" title={audioRoomJoinState(selectedRoom, rooms.capabilities).label} message={audioRoomJoinState(selectedRoom, rooms.capabilities).message}/>
   {:else if !rooms?.enabled}<SectionState kind="empty" title="Audio Rooms are not available" message="The server says audio rooms are switched off right now."/>
   {:else}
     {#each [["live","Live now",rooms.live,rooms.liveError],["scheduled","Scheduled",rooms.scheduled,rooms.scheduledError]] as [status,label,roomPage,roomError]}
       <h3 class="section-title">{label}</h3>
       {#if roomError}<p class="inline-error padded" role="alert">{label} rooms did not load: {appErrorMessage(roomError)}</p>
       {:else if !(roomPage as typeof rooms.live).items.length}<p class="hub-note">No {status} rooms right now.</p>
       {:else}<div class="v3-grid">{#each (roomPage as typeof rooms.live).items as r(r.id)}<button class="v3-card" onclick={()=>selectedRoom=r}><strong>{r.title}</strong><span>{r.description}</span><small>{r.status}{r.hostHandle?` · @${r.hostHandle}`:""} · {r.speakerCount} speaking · {r.listenerCount} listening{#if r.scheduledAt} · {new Date(r.scheduledAt).toLocaleString("en-GB")}{/if}</small><small>View room details. Joining audio is not in the browser yet.</small></button>{/each}</div>{/if}
       {#if (roomPage as typeof rooms.live).nextCursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={()=>moreRooms(status as "live"|"scheduled")}>Load more {status} rooms</button></p>{/if}
     {/each}
   {/if}
 {:else if view==="creator"}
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
       {#each creator.topPosts as t(t.postId)}<article class="v3-row"><div><p>{t.excerpt||t.kind}</p><small>{t.likes} likes · {t.reactions} reactions · {t.replies} replies · {t.reposts} reposts · {t.shares} shares · {t.saves} saves{#if creator.viewTrackingSince} · {t.views} views{/if}</small></div></article>{/each}
     {/if}
   {:else}<SectionState kind="empty" title="No insights yet" message="The server returned no creator figures."/>{/if}
 {:else if view==="mail"}
   <Mail {v3}/>
 {:else}
   {#if view==="saved"&&collectionsError}<p class="inline-error padded" role="alert">Collections did not load: {collectionsError} Your saved posts below are still real.</p>{/if}
   {#if view==="saved"&&items.length&&!selected}<h3 class="section-title">Collections</h3><div class="chip-row padded-row">{#each items as i(i.id)}<button class="chip" onclick={()=>openItem(i)}>{i.title} · {i.count??0}</button>{/each}</div>{#if collectionsMore}<p class="hub-note">Showing your first 50 collections.</p>{/if}{/if}
   {#if view!=="saved"&&!selected}<label class="search-field v3-search"><Icon name="search" size={18}/><span class="visually-hidden">Search loaded</span><input type="search" bind:value={query} placeholder="Search what loaded"/></label>
   {#if !shownItems.length}<SectionState kind="empty" title="Nothing here yet" message="Only real server results are shown."/>{/if}
   <div class="v3-grid">{#each shownItems as i(i.id)}<article class="v3-card"><button class="v3-card-main" onclick={()=>openItem(i)}><strong>{i.title}</strong><span>{i.description}</span><small>{i.meta}{i.count!==null?` · ${i.count.toLocaleString("en-GB")}`:""}</small></button>
     {#if view==="feeds"}<button class="text-link" onclick={()=>act(i.id,async()=>{await v3.pinFeed(i.id,!i.pinned);items=items.map(x=>x.id===i.id?{...x,pinned:!x.pinned}:x)})}>{i.pinned?"Unpin":"Pin"}</button>{/if}</article>{/each}</div>{/if}
   {#if selected&&view==="packs"}
     <p class="hub-note">{selected.followed?"You already follow this pack. Applying it again only follows anyone new.":"You do not follow this pack yet."}</p>
     <button class="button primary" disabled={!!busy} onclick={()=>act("pack",async()=>{packResult=await v3.followStarterPack(selected!.id);selected={...selected!,followed:packResult.followed}})}>{selected.followed?"Apply this pack again":"Follow this pack"}</button>
     {#if packResult}<p class="hub-note" role="status">Followed {packResult.summary.followed} · {packResult.summary.pending} requested · {packResult.summary.alreadyFollowing} already following · {packResult.summary.skipped} skipped · {packResult.summary.feedsFollowed} feeds followed · {packResult.followerCount} pack followers.</p>{/if}
     {#if unavailableMembers}<p class="hub-note">{unavailableMembers} member{unavailableMembers===1?"":"s"} cannot be shown to you.</p>{/if}
     {#each people as p(p.id||p.handle)}<button class="person-row v3-person" onclick={()=>onIdentity(p.handle)}><Avatar identity={p} size={42}/><span><strong>{p.displayName}</strong><small>@{p.handle}</small></span></button>{/each}
     {#if !people.length&&!unavailableMembers&&!detailError&&!busy}<SectionState kind="empty" title="Nobody in this pack" message="This pack has no members yet."/>{/if}
   {/if}
   {#if detailError}<p class="inline-error padded" role="alert">This did not load: {detailError}</p>{/if}
   {#if view==="saved"&&selected&&unavailableCollectionItems}<p class="hub-note padded" role="status">{unavailableCollectionItems} saved item{unavailableCollectionItems===1?"":"s"} in this collection cannot be shown to you.</p>{/if}
   {#if feedNotice}<p class="hub-note padded" role="status">{feedNotice}</p>{/if}
   {#if view!=="packs"}
     {#if posts.length}{#each posts as post(post.id)}<PostRow {post} {api} {myHandle} {onIdentity}/>{/each}
     {:else if (view==="saved"||selected)&&!feedNotice&&!detailError&&!busy&&!unavailableCollectionItems}<SectionState kind="empty" title="No posts here" message="Nothing real is in this list yet."/>{/if}
     {#if more&&cursor}<p class="load-more"><button class="button secondary" disabled={!!busy} onclick={loadMore}>Load more</button></p>{/if}
   {/if}
 {/if}
</section>
