<script lang="ts">
  import { onMount } from "svelte";
  import Avatar from "./Avatar.svelte"; import Icon from "./Icon.svelte"; import PostRow from "./PostRow.svelte"; import SectionState from "./SectionState.svelte";
  import { appErrorMessage, relativeTime, safeWebUrl, type AppApi, type Identity, type Post } from "./api";
  import { pollPercent, type Channel, type ChannelMessage, type Community, type Draft, type Reel, type Simple, type V3Api } from "./v3";
  export type Surface="channels"|"communities"|"reels"|"saved"|"drafts"|"feeds"|"packs"|"rooms"|"stories"|"board"|"creator"|"topics";
  let {view,api,v3,myHandle,onIdentity,go}:{view:Surface;api:AppApi;v3:V3Api;myHandle:string;onIdentity:(h:string)=>void;go:(v:string)=>void}=$props();
  let loadState = $state<"loading"|"ready"|"error">("loading");
  let error = $state(""); let action = $state(""); let busy = $state("");
  let channels = $state<Channel[]>([]); let channel = $state<Channel|null>(null);
  let messages = $state<ChannelMessage[]>([]); let filter = $state("all");
  let cursor = $state<string|null>(null); let more = $state(false);
  let communities = $state<Community[]>([]); let community = $state<Community|null>(null);
  let posts = $state<Post[]>([]); let items = $state<Simple[]>([]);
  let drafts = $state<Draft[]>([]); let reels = $state<Reel[]>([]); let selectedReel = $state("");
  let people = $state<Identity[]>([]); let boardIds = $state<string[]>([]);
  let creator = $state<Record<string,unknown>>({});
  let stories = $state<Array<{id:string;title:string;handle:string;seen:boolean}>>([]);
  let title = $state(""); let description = $state(""); let draft = $state("");
  let pollA = $state(""); let pollB = $state(""); let selected = $state<Simple|null>(null); let query = $state("");
  const shownItems=$derived(items.filter(i=>!query||`${i.title} ${i.description} ${i.meta}`.toLowerCase().includes(query.toLowerCase())));
  async function load(){loadState="loading";error="";channel=null;community=null;selected=null;posts=[];try{
    if(view==="channels"){const p=await v3.channels(filter);channels=p.items;cursor=p.nextCursor;more=p.hasMore}
    else if(view==="communities"){const p=await v3.communities();communities=p.items;cursor=p.nextCursor;more=p.hasMore}
    else if(view==="reels"){reels=await v3.reels();selectedReel=reels[0]?.id??""}
    else if(view==="saved"){const [p,c]=await Promise.all([v3.saves(),v3.collections().catch(()=>({items:[],nextCursor:null,hasMore:false}))]);posts=p.items;cursor=p.nextCursor;more=p.hasMore;items=c.items}
    else if(view==="drafts")drafts=(await v3.drafts()).items;
    else if(view==="feeds")items=await v3.feeds();
    else if(view==="packs")items=(await v3.starterPacks()).items;
    else if(view==="rooms")items=(await v3.audioRooms()).items;
    else if(view==="topics")items=await v3.topics();
    else if(view==="stories")stories=await v3.stories();
    else if(view==="board")boardIds=(await v3.board()).ids;
    else if(view==="creator")creator=await v3.creator();
    loadState="ready"}catch(e){error=appErrorMessage(e);loadState="error"}}
  async function act(key:string,fn:()=>Promise<void>){if(busy)return;busy=key;action="";try{await fn()}catch(e){action=appErrorMessage(e)}finally{busy=""}}
  async function openChannel(c:Channel){channel=c;loadState="loading";try{channel=await v3.channel(c.id);const p=await v3.channelMessages(c.id);messages=p.items;cursor=p.nextCursor;more=p.hasMore;loadState="ready"}catch(e){error=appErrorMessage(e);loadState="error"}}
  async function openCommunity(c:Community){community=c;loadState="loading";try{community=await v3.community(c.id);const p=await v3.communityPosts(c.id);posts=p.items;cursor=p.nextCursor;more=p.hasMore;loadState="ready"}catch(e){error=appErrorMessage(e);loadState="error"}}
  async function openItem(i:Simple){selected=i;posts=[];people=[];await act(i.id,async()=>{
    if(view==="feeds")posts=(await v3.feedItems(i.id)).items;
    else if(view==="topics")posts=(await v3.topicItems(i.id)).items;
    else if(view==="packs"){const d=await v3.starterPack(i.id);selected=d.pack;people=d.members}
    else if(view==="saved")posts=await v3.collectionItems(i.id);
  })}
  onMount(load);
  const labels:Record<Surface,[string,string]>={channels:["Channels","Announcements from creators. Follow, react and vote — channels have no replies by design."],communities:["Communities","Real communities, members and posts."],reels:["Reels","Video posts, one player at a time."],saved:["Saved","Your saved posts and collections, once — never duplicated."],drafts:["Drafts","Unfinished posts saved to modula."],feeds:["My Feeds","Built-in and custom feeds from the server."],packs:["Starter Packs","Packs you can preview before following anyone."],rooms:["Audio Rooms","Live and scheduled rooms. Joining audio is not in the browser yet."],stories:["Stories","The real stories rail. The viewer stays in the app until web media playback is proven."],board:["Board","Your saved Board layout. Widgets do not run on the web yet."],creator:["Creator Studio","Real insights for the last 28 days. No payments or payouts here."],topics:["Topics","Curated topic feeds from modula."]};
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
       {#each m.poll.options as o(o.id)}<button class="poll-option" class:on={m.poll.viewerOptionId===o.id} disabled={m.poll.closed||!!busy||(!channel.followed&&!channel.owned)} onclick={()=>act(m.id,async()=>{const p=await v3.voteChannel(channel!.id,m.id,o.id);messages=messages.map(x=>x.id===m.id?{...x,poll:p}:x)})}>
       <span>{o.text}</span><span>{pollPercent(o,m.poll.totalVotes)===null?"":`${pollPercent(o,m.poll.totalVotes)}%`}</span></button>{/each}
       <small>{m.poll.closed?"Poll closed":`Closes ${new Date(m.poll.closesAt).toLocaleString("en-GB")}`}{m.poll.totalVotes!==null?` · ${m.poll.totalVotes} votes`:" · results hidden for now"}{!channel.followed&&!channel.owned?" · follow to vote":""}</small></div>{/if}
     <footer><small>{relativeTime(m.createdAt)}</small><button class="text-link" aria-pressed={m.viewerReaction==="like"} disabled={!!busy||(!channel.followed&&!channel.owned)} onclick={()=>act(m.id,async()=>{const r=await v3.reactChannel(channel!.id,m.id,m.viewerReaction==="like"?null:"like");messages=messages.map(x=>x.id===m.id?{...x,reactionTotal:r.total,viewerReaction:r.viewerReaction}:x)})}><Icon name="heart" size={17}/> {m.reactionTotal||""}</button></footer>
   </article>{/each}
   {#if more&&cursor}<p class="load-more"><button class="button secondary" onclick={()=>act("more",async()=>{const p=await v3.channelMessages(channel!.id,cursor);messages=[...messages,...p.items.filter(x=>!messages.some(y=>y.id===x.id))];cursor=p.nextCursor;more=p.hasMore})}>Load more</button></p>{/if}

 {:else if community}
   <div class="v3-toolbar"><span>{community.memberCount.toLocaleString("en-GB")} members · {community.category} · {community.visibility}</span>
   <button class="button primary small" disabled={!!busy||community.membership==="banned"} onclick={()=>act("join",async()=>{await v3.joinCommunity(community!.id,community!.membership==="none");community=await v3.community(community!.id)})}>{community.membership==="active"?"Leave":community.membership==="pending"?"Requested":"Join"}</button></div>
   {#if !posts.length}<SectionState kind="empty" title="No community posts yet" message="Real posts will live here."/>{/if}
   {#each posts as post(post.id)}<PostRow {post} {api} {myHandle} {onIdentity}/>{/each}

 {:else if view==="channels"}
   <div class="text-tabs" role="tablist" aria-label="Channels">{#each [["all","All"],["followed","Following"],["owned","Yours"]] as [id,label]}<button role="tab" aria-selected={filter===id} class:on={filter===id} onclick={()=>{filter=id;load()}}>{label}</button>{/each}</div>
   <details class="v3-create"><summary>Create a channel</summary><form onsubmit={(e)=>{e.preventDefault();act("create",async()=>{const c=await v3.createChannel(title,description);title="";description="";await openChannel(c)})}}><label>Title<input bind:value={title} maxlength="80" required/></label><label>Description<textarea bind:value={description} maxlength="280" rows="2"></textarea></label><button class="button primary">Create</button></form></details>
   {#if !channels.length}<SectionState kind="empty" title="No channels here" message="No invented channels, photos, unread counts or notifications."/>{/if}
   <div class="v3-grid">{#each channels as c(c.id)}<button class="v3-card" onclick={()=>openChannel(c)}><span class="v3-mark"><Icon name="spark" size={23}/></span><strong>{c.title}</strong><span>{c.description}</span><small>{c.followerCount} followers · {c.messageCount} posts{c.ownerHandle?` · @${c.ownerHandle}`:""}</small></button>{/each}</div>

 {:else if view==="communities"}
   <details class="v3-create"><summary>Create a community</summary><form onsubmit={(e)=>{e.preventDefault();act("create",async()=>{const c=await v3.createCommunity(title,query||"General",description);await openCommunity(c)})}}><label>Name<input bind:value={title} maxlength="120" required/></label><label>Category<input bind:value={query} maxlength="80" placeholder="General"/></label><label>Description<textarea bind:value={description} rows="2"></textarea></label><button class="button primary">Create</button></form></details>
   {#if !communities.length}<SectionState kind="empty" title="No communities yet" message="When communities exist, they will be here."/>{/if}
   <div class="v3-grid">{#each communities as c(c.id)}<button class="v3-card" onclick={()=>openCommunity(c)}><span class="v3-mark"><Icon name="identity" size={23}/></span><strong>{c.name}</strong><span>{c.description}</span><small>{c.memberCount} members · {c.category}</small></button>{/each}</div>

 {:else if view==="reels"}
   {#if !reels.length}<SectionState kind="empty" title="No reels yet" message="Real video posts will appear here."/>
   {:else}<div class="reel-layout"><nav aria-label="Reels">{#each reels as r(r.id)}<button class:on={selectedReel===r.id} onclick={()=>selectedReel=r.id}><Avatar identity={r.author} size={36}/><span><strong>{r.author.displayName}</strong><small>{r.caption||"Video post"}</small></span></button>{/each}</nav>
   <div>{#each reels.filter(r=>r.id===selectedReel) as r(r.id)}{#if r.post}<PostRow post={r.post} {api} {myHandle} {onIdentity}/>{:else}<SectionState kind="empty" title="Video unavailable" message="The server listed this reel without its post, so nothing is faked."/>{/if}{/each}</div></div>{/if}

 {:else if view==="drafts"}
   <form class="v3-compose" onsubmit={(e)=>{e.preventDefault();act("draft",async()=>{await v3.saveDraft(draft);draft="";await load()})}}><label>New draft<textarea bind:value={draft} rows="3" maxlength="5000" required></textarea></label><button class="button primary">Save draft</button></form>
   {#if !drafts.length}<SectionState kind="empty" title="No drafts" message="Saved drafts will live here."/>{/if}
   {#each drafts as d(d.id)}<article class="v3-row"><div><p>{d.text||"Empty draft"}</p><small>{d.state} · {d.audience} · {relativeTime(d.updatedAt)}</small></div><span><button class="button primary small" disabled={!!busy||d.state!=="editing"} onclick={()=>act(d.id,async()=>{await v3.publishDraft(d);await load()})}>Publish</button> <button class="button secondary small" disabled={!!busy} onclick={()=>act(d.id,async()=>{await v3.deleteDraft(d);drafts=drafts.filter(x=>x.id!==d.id)})}>Delete</button></span></article>{/each}

 {:else if view==="stories"}
   {#if !stories.length}<SectionState kind="empty" title="No stories right now" message="The rail is empty, honestly."/>{/if}
   <div class="v3-grid">{#each stories as s(s.id)}<article class="v3-card"><strong>{s.title}</strong><small>{s.handle?`@${s.handle} · `:""}{s.seen?"Seen":"New"}</small></article>{/each}</div>
 {:else if view==="board"}
   <div class="v3-grid">{#each boardIds as id(id)}<article class="v3-card"><span class="v3-mark"><Icon name="modules"/></span><strong>{id.replace(/[-_]+/g," ")}</strong><small>Saved layout only — no widget is running on web</small></article>{/each}</div>
 {:else if view==="creator"}
   <div class="v3-grid">{#each Object.entries(creator).filter(([,v])=>typeof v==="number"||typeof v==="string") as [k,v]}<article class="v3-card"><strong class="v3-number">{typeof v==="number"?v.toLocaleString("en-GB"):v}</strong><small>{k.replace(/([A-Z])/g," $1").toLowerCase()}</small></article>{/each}</div>
   {#if !Object.keys(creator).length}<SectionState kind="empty" title="No insights yet" message="The server returned no creator figures."/>{/if}
 {:else}
   {#if view==="saved"&&items.length&&!selected}<h3 class="section-title">Collections</h3><div class="chip-row padded-row">{#each items as i(i.id)}<button class="chip" onclick={()=>openItem(i)}>{i.title} · {i.count??0}</button>{/each}</div>{/if}
   {#if view!=="saved"&&!selected}<label class="search-field v3-search"><Icon name="search" size={18}/><span class="visually-hidden">Search loaded</span><input type="search" bind:value={query} placeholder="Search what loaded"/></label>
   {#if !shownItems.length}<SectionState kind="empty" title="Nothing here yet" message="Only real server results are shown."/>{/if}
   <div class="v3-grid">{#each shownItems as i(i.id)}<article class="v3-card"><button class="v3-card-main" onclick={()=>view==="rooms"?undefined:openItem(i)}><strong>{i.title}</strong><span>{i.description}</span><small>{i.meta}{i.count!==null?` · ${i.count.toLocaleString("en-GB")}`:""}</small></button>
     {#if view==="feeds"}<button class="text-link" onclick={()=>act(i.id,async()=>{await v3.pinFeed(i.id,!i.on);items=items.map(x=>x.id===i.id?{...x,on:!x.on}:x)})}>{i.on?"Unpin":"Pin"}</button>{/if}</article>{/each}</div>{/if}
   {#if selected&&view==="packs"}<button class="button primary" disabled={!!busy} onclick={()=>act("pack",async()=>{await v3.followStarterPack(selected!.id);action=""})}>Follow this pack</button>
     {#each people as p(p.id||p.handle)}<button class="person-row v3-person" onclick={()=>onIdentity(p.handle)}><Avatar identity={p} size={42}/><span><strong>{p.displayName}</strong><small>@{p.handle}</small></span></button>{/each}{/if}
   {#if posts.length}{#each posts as post(post.id)}<PostRow {post} {api} {myHandle} {onIdentity}/>{/each}
   {:else if view==="saved"||selected}<SectionState kind="empty" title="No posts here" message="Nothing real is in this list yet."/>{/if}
 {/if}
</section>
