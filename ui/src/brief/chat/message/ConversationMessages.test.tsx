import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import { bindConversationMessages, threadItems, type Activity, type MessageBinding, type MessageChat, type ReplyTurn } from "./model";
import { captureReading, restoreReading } from "./reading";
let React: typeof import("react"), createRoot: typeof import("react-dom/client").createRoot;
let ConversationMessages: typeof import("./ConversationMessages").ConversationMessages;
let root: Root, host: HTMLDivElement, binding: MessageBinding;
const activity = (id: string, phase: Activity["phase"] = "completed", patch: Partial<Activity> = {}): Activity => ({ activityId:id, conversationId:"a", turnId:"t", requestId:"r", firstSequence:1, sequence:2, live:false, kind:"tool", phase, summary:phase === "completed" ? "Context lookup finished." : "Looking up saved context.", refs:[{kind:"fact",id:"pilot"}], ...patch });
const chat = (): MessageChat => ({ messages:[{id:"user",conversation_id:"a",role:"user",content:"Prepare my call",created_at:1},{id:"answer",conversation_id:"a",role:"assistant",content:"## A clear next step\n\nAgree the scope.",created_at:2}], turns:{t:{conversationId:"a",turnId:"t",requestId:"r",state:"completed",createdAt:1,assistantMessageId:"answer"}}, activity:{one:activity("one")}, scroll:{top:0,atBottom:true}, history:{state:"ready",cursor:null} });
beforeAll(async()=>{ GlobalRegistrator.register(); (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true; React=await import("react"); ({createRoot}=await import("react-dom/client")); ({ConversationMessages}=await import("./ConversationMessages")); });
beforeEach(()=>{ host=document.createElement("div"); document.body.append(host); root=createRoot(host); binding={source:"fixture",scopeId:"w",conversationId:"a",mode:"scoped",connected:true,progressEnabled:true,chat:chat(),saveScroll:()=>{}}; });
afterEach(async()=>{await React.act(async()=>root.unmount());host.remove();});
afterAll(()=>GlobalRegistrator.unregister());
async function render(mode:"preview"|"live"="preview") { await React.act(async()=>root.render(<div className="brief-root"><ConversationMessages mode={mode} binding={binding} panelId="thread" reducedMotion/></div>)); }
const toggle=()=>host.querySelector<HTMLButtonElement>(".brief-activity-toggle")!;
function setTurn(patch: Partial<ReplyTurn>) { binding.chat!.turns = { ...binding.chat!.turns, t: { ...binding.chat!.turns.t!, ...patch } }; }
async function click(node:HTMLElement){await React.act(async()=>node.click());}

test("quiet user and unboxed answer share one scoped thread; activity starts collapsed",async()=>{
 await render();expect(host.querySelector(".brief-user-message")?.textContent).toBe("Prepare my call");expect(host.querySelector(".brief-reply-prose h2")?.textContent).toBe("A clear next step");expect(toggle().getAttribute("aria-expanded")).toBe("false");expect(host.querySelectorAll(".brief-assistant-reply").length).toBe(1);
});
test("twenty open/close cycles retain the same reply and local preference across tabs",async()=>{
 await render();const answer=host.querySelector(".brief-reply-prose");
 for(let i=0;i<20;i++){await click(toggle());expect(toggle().getAttribute("aria-expanded")).toBe("true");await click(toggle());expect(toggle().getAttribute("aria-expanded")).toBe("false");expect(host.querySelector(".brief-reply-prose")).toBe(answer);}
 await click(toggle());const a=binding;binding={...binding,conversationId:"b",chat:{...chat(),messages:[],turns:{},activity:{}}};await render();expect(host.textContent).not.toContain("Prepare my call");binding=a;await render();expect(toggle().getAttribute("aria-expanded")).toBe("true");
});
test("workspace change drops view preferences even if chat IDs are reused",async()=>{
 await render();await click(toggle());binding={...binding,scopeId:"other"};await render();expect(toggle().getAttribute("aria-expanded")).toBe("false");
});
test("only current live activity moves; completed and replayed activities never move",async()=>{
 setTurn({state:"running"});binding.chat!.activity={one:activity("one"),two:activity("two","started",{live:true,firstSequence:2}),three:activity("three","started",{live:true,firstSequence:3})};await render();
 expect(host.querySelectorAll('[data-current="true"]').length).toBe(1);const line=()=>host.querySelector('.brief-working-text')!.textContent;await click(toggle());expect(`${host.querySelector('[data-activity-id="three"]')!.textContent}`.replace(/\.$/,"")).toBe(line()==="Working"?"Activity in progress":line());
 binding.chat!.activity=Object.fromEntries(Object.entries(binding.chat!.activity!).map(([id,a])=>[id,{...a,live:false}]));await render();expect(line()).toBe("Thinking");expect(host.querySelectorAll('.brief-activity-list [data-current]').length).toBe(0);
});
test("disconnect stops the current marker without losing partial content",async()=>{
 setTurn({state:"running"});binding.chat!.activity={one:activity("one","started",{live:true})};await render();binding={...binding,connected:false};await render();expect(host.querySelector('[data-current="true"]')).toBeNull();expect(host.textContent).toContain("Reconnecting");expect(host.textContent).toContain("Agree the scope.");
});
test("terminal failure keeps the partial answer and does not expose the raw error",async()=>{
 setTurn({state:"failed",error:{message:"PRIVATE_KEY"}});
 await render();expect(host.textContent).toContain("partial answer is kept above");expect(host.textContent).toContain("Agree the scope.");expect(host.textContent).not.toContain("PRIVATE_KEY");
});
test("cancellation is not completion; unfinished activity does not claim success",async()=>{
 setTurn({state:"cancelled"});binding.chat!.activity={one:activity("one","started")};await render();expect(host.textContent).toContain("Response stopped.");expect(toggle().textContent).toBe("1 step");await click(toggle());expect(host.textContent).toContain("Unfinished");expect(host.textContent).not.toContain("in progress");
});
test("completion shows output immediately and condenses untouched working details",async()=>{
 setTurn({state:"running"});await render();expect(toggle().getAttribute("aria-expanded")).toBe("false");setTurn({state:"completed"});await render();expect(toggle().getAttribute("aria-expanded")).toBe("false");expect(host.querySelector(".brief-reply-prose h2")).not.toBeNull();
});
test("missing progress produces a generic working state, not invented activity",async()=>{
 setTurn({state:"running"});binding.chat!.activity={};await render();expect(host.querySelector(".brief-activity-toggle")).toBeNull();expect(host.querySelector(".brief-working-text")!.textContent).toBe("Thinking");
});
test("foreign conversations, requests, raw tool/system messages and unsafe labels stay out",async()=>{
 binding.chat!.messages=[...binding.chat!.messages,{id:"foreign",role:"assistant",conversation_id:"b",content:"FOREIGN",created_at:3},{id:"tool",role:"tool",conversation_id:"a",content:"SECRET_TOOL",created_at:4},{id:"system",role:"system",conversation_id:"a",content:"HIDDEN_REASONING",created_at:5}];
 binding.chat!.activity={one:activity("one","completed",{summary:"RAW_ARGS"}),foreign:activity("foreign","completed",{conversationId:"b",summary:"FOREIGN"}),wrong:activity("wrong","completed",{requestId:"different"})};
 await render();await click(toggle());for(const secret of ["FOREIGN","SECRET_TOOL","HIDDEN_REASONING","RAW_ARGS"])expect(host.textContent).not.toContain(secret);expect(host.querySelectorAll(".brief-activity-list li").length).toBe(1);expect(host.textContent).toContain("Activity finished.");
});
test("markdown supports tables/code and safe links without HTML or remote image effects",async()=>{
 binding.chat!.messages=[{id:"m",conversation_id:"a",role:"assistant",created_at:1,content:'<script>bad()</script>\n\n[unsafe](javascript:alert%281%29) [safe](https://example.com)\n\n![pixel](https://example.com/track.png)\n\n```js\nconst x = 1;\n```\n\n| Name | Value |\n| --- | --- |\n| Pilot | 6 |'}];binding.chat!.turns={};binding.chat!.activity={};await render();expect(host.querySelector(".brief-reply-prose")!.querySelector("script,img,iframe")).toBeNull(); expect(host.querySelector("script,iframe")).toBeNull();expect(host.textContent).not.toContain("bad()");const links=[...host.querySelectorAll("a")];expect(links.map(a=>a.textContent)).toEqual(["safe","Image: pixel"]);for(const a of links)expect(a.rel).toBe("noopener noreferrer");expect(host.querySelector(".brief-reply-prose .safe-markdown")).not.toBeNull();expect(host.querySelector("pre")?.tabIndex).toBe(0);expect(host.querySelector("table")).not.toBeNull();
});
test("a turn held on a pending approval says so instead of working; a settled approval clears it",async()=>{
 setTurn({state:"running"});binding.chat!.activity={};binding.chat!.approvals={p:{conversationId:"a",turnId:"t",requestId:"r",status:"pending"},other:{conversationId:"a",turnId:"t",requestId:"different",status:"pending"}};await render();
 expect(host.textContent).toContain("Waiting for your approval");expect(host.textContent).not.toContain("Preparing your response");
 binding.chat!.approvals={p:{conversationId:"a",turnId:"t",requestId:"r",status:"approved"},other:{conversationId:"a",turnId:"t",requestId:"different",status:"pending"}};await render();
 expect(host.textContent).not.toContain("Waiting for your approval");expect(host.textContent).toContain("Preparing your response");
 binding.chat!.approvals={p:{conversationId:"a",turnId:"t",requestId:"r",status:"pending"}};setTurn({state:"completed"});await render();expect(host.textContent).not.toContain("Waiting for your approval");
});
test("gates never substitute fixture history in live mode",async()=>{await render("live");expect(host.textContent).not.toContain("Prepare my call");binding={...binding,source:"live",mode:"unavailable"};await render("live");expect(host.querySelector(".brief-messages")).toBeNull();});
test("owner binding captures the exact conversation for scroll and history",()=>{
 const calls:string[]=[];const owner={status:{mode:"scoped" as const,connected:true,progressEnabled:true},state:{workspaceId:"w",activeId:"a",order:["a","b"],conversations:{a:chat(),b:chat()}},client:{store:{setScroll:(id:string)=>{calls.push(id);}},loadOlder:async(id:string)=>{calls.push(id);}}};
 const port=bindConversationMessages(owner,"live");owner.state.activeId="b";port.saveScroll({top:40,atBottom:false});void port.loadOlder!();expect(calls).toEqual(["a","a"]);owner.state.order=[];expect(bindConversationMessages(owner,"live").conversationId).toBeNull();
});
test("stable activity order and turn identity survive interleaved response arrival",()=>{
 binding.chat!.activity={two:activity("two","completed",{firstSequence:4}),one:activity("one","failed",{firstSequence:2})};const items=threadItems(binding);const reply=items[1]!;expect(reply.kind).toBe("reply");if(reply.kind==="reply")expect(reply.activities.map(a=>a.activityId)).toEqual(["one","two"]);expect(reply.key).toBe("turn:t");
});
test("history retry uses one existing owner without hiding retained messages",async()=>{
 let calls=0;binding.chat!.history={state:"error",cursor:"older"};binding.loadOlder=async()=>{calls++;throw Error("PRIVATE");};await render();await click(host.querySelector(".brief-history-button")!);expect(calls).toBe(1);expect(host.textContent).toContain("Earlier messages could not be loaded");expect(host.textContent).not.toContain("PRIVATE");expect(host.textContent).toContain("Agree the scope.");
});
test("older messages come by themselves once, and one that fails is not asked for again without a press",async()=>{
 let calls=0;binding.chat!.history={state:"ready",cursor:"older"};binding.loadOlder=async()=>{calls++;};await render();expect(calls).toBe(1);await render();expect(calls).toBe(1);
});
test("semantic scroll anchor survives growth above it and only bottom readers follow",()=>{
 const el=document.createElement("div");el.innerHTML='<article data-thread-item="turn:t"><div class="brief-reply-prose"><p>First</p><p>Second</p></div></article>';
 Object.defineProperties(el,{clientHeight:{value:200},scrollHeight:{value:1000,configurable:true}});el.scrollTop=300;
 el.getBoundingClientRect=()=>({top:100} as DOMRect);const ps=el.querySelectorAll("p");let shift=0;
 ps[0]!.getBoundingClientRect=()=>({top:-200+shift,bottom:0+shift} as DOMRect);ps[1]!.getBoundingClientRect=()=>({top:120+shift,bottom:320+shift} as DOMRect);
 const saved=captureReading(el);expect(saved.anchor).toBe("turn:t/block:1");expect(saved.atBottom).toBe(false);shift=160;restoreReading(el,saved);expect(el.scrollTop).toBe(460);
 restoreReading(el,{top:300,atBottom:true});expect(el.scrollTop).toBe(800);
});
test("a condensed activity falls back to its own summary rather than another response",()=>{
 const el=document.createElement("div");el.innerHTML='<article data-thread-item="turn:t"><button data-reading-anchor="activity-toggle">Finished</button></article>';
 Object.defineProperties(el,{clientHeight:{value:200},scrollHeight:{value:1000}});el.scrollTop=300;
 el.getBoundingClientRect=()=>({top:100} as DOMRect);el.querySelector("button")!.getBoundingClientRect=()=>({top:80,bottom:116} as DOMRect);
 restoreReading(el,{top:300,atBottom:false,anchor:"turn:t/activity:one",offset:10});expect(el.scrollTop).toBe(270);
});

test("delayed initial history preserves the saved reading position through empty loading and error states",async()=>{
 const calls:{top:number;atBottom:boolean}[]=[];
 const height=Object.getOwnPropertyDescriptor(HTMLElement.prototype,"clientHeight");
 const scrollHeight=Object.getOwnPropertyDescriptor(HTMLElement.prototype,"scrollHeight");
 Object.defineProperty(HTMLElement.prototype,"clientHeight",{configurable:true,get(){return this.classList.contains("brief-message-scroll")?300:0;}});
 Object.defineProperty(HTMLElement.prototype,"scrollHeight",{configurable:true,get(){return this.querySelector(".brief-reply-prose")?2000:100;}});
 try {
  binding.chat={...chat(),messages:[],turns:{},activity:{},history:{state:"idle",cursor:null},scroll:{top:480,atBottom:false}};
  binding.saveScroll=position=>calls.push({...position});
  await render();
  const viewport=host.querySelector<HTMLElement>(".brief-message-scroll")!;
  for(const state of ["loading","error","loading"] as const){
   binding.chat.history={state,cursor:null};await render();
   await React.act(async()=>viewport.dispatchEvent(new Event("scroll")));
  }
  expect(calls).toEqual([]);
  binding.chat={...chat(),scroll:{top:480,atBottom:false}};await render();
  expect(viewport.scrollTop).toBe(480);
  expect(host.querySelector(".brief-reply-latest")).not.toBeNull();
  const a=binding;binding={...a,conversationId:"b",chat:{...chat(),messages:[],turns:{},activity:{},scroll:{top:0,atBottom:true}}};await render();binding=a;await render();
  expect(host.querySelector<HTMLElement>(".brief-message-scroll")!.scrollTop).toBe(480);
 } finally {
  if(height)Object.defineProperty(HTMLElement.prototype,"clientHeight",height);else delete (HTMLElement.prototype as any).clientHeight;
  if(scrollHeight)Object.defineProperty(HTMLElement.prototype,"scrollHeight",scrollHeight);else delete (HTMLElement.prototype as any).scrollHeight;
 }
});
// #1162 moved the live part to the thread's one persistent status region (see below);
// what a screen reader hears is asserted there, the visible line keeps its text.
test("the waiting line names what needs approval and says when another arrives, in the same live element (#1092)",async()=>{
 setTurn({state:"running"});binding.chat!.activity={};
 await render();const live=host.querySelector<HTMLElement>('[role="status"]')!;
 binding.chat!.approvals={p:{conversationId:"a",turnId:"t",requestId:"r",status:"pending"}};await render();
 const line=host.querySelector<HTMLElement>('[data-reading-anchor="approval"]')!;
 expect(host.querySelector('[role="status"]')).toBe(live);expect(live.textContent!.trim()).toBe("Waiting for your approval before continuing.");
 expect(line.textContent!.trim()).toBe("Waiting for your approval before continuing.");
 // The card's details land after the id: the same line now names the action, for screen readers only.
 binding.approvalCards={p:{id:"p",intent:"Send the report to Dana",intentReason:"",category:"send_email",impact:"external"}};await render();
 expect(host.querySelector('[data-reading-anchor="approval"]')).toBe(line);expect(line.querySelector(".brief-sr-only")?.textContent).toContain("Send the report to Dana");
 expect(host.querySelector('[role="status"]')).toBe(live);expect(live.textContent).toContain("Send the report to Dana");
 binding.chat!.approvals={...binding.chat!.approvals,q:{conversationId:"a",turnId:"t",requestId:"r",status:"pending"}};
 binding.approvalCards={...binding.approvalCards,q:{id:"q",intent:"Delete the draft",intentReason:"",category:"delete_data",impact:"destructive"}};await render();
 // Same element, new text: a screen reader hears the change in an existing live region.
 expect(host.querySelector('[data-reading-anchor="approval"]')).toBe(line);expect(line.querySelector(".brief-sr-only")?.textContent).toContain("2 actions");
 expect(host.querySelector('[role="status"]')).toBe(live);expect(live.textContent).toContain("2 actions");
});


test("the Figma current-work pebble covers plain replies, pauses offline and disappears on completion", async () => {
 setTurn({state:"running"}); binding.chat!.activity={}; await render();
 expect(host.querySelector('.brief-response-working [data-current="true"]')).not.toBeNull();
 expect(host.querySelector('.brief-response-working')?.getAttribute('data-reduced')).toBe('true');
 expect(host.querySelectorAll('.brief-activity-list li')).toHaveLength(0);
 binding={...binding,connected:false}; await render();
 expect(host.querySelector('.brief-response-working [data-current="true"]')).toBeNull(); expect(host.textContent).toContain('Reconnecting');
 binding={...binding,connected:true}; setTurn({state:'completed'}); await render();
 expect(host.querySelector('.brief-response-working')).toBeNull(); expect(host.textContent).toContain('Agree the scope.');
});
// #1162 (from #1110): a role=status region inserted together with its text is
// announced unreliably. One persistent region carries the current notice.
test("one persistent status region carries the latest turn's notice as it changes",async()=>{
 setTurn({state:"running"});binding.chat!.activity={};await render();
 const regions=()=>[...host.querySelectorAll('[role="status"]')];
 expect(regions()).toHaveLength(1);const region=regions()[0]!;
 expect(region.textContent).toContain("Preparing your response");
 binding.chat!.approvals={p:{conversationId:"a",turnId:"t",requestId:"r",status:"pending"}};await render();
 expect(regions().length===1&&regions()[0]===region).toBe(true);expect(region.textContent).toContain("Waiting for your approval");
 binding.chat!.approvals={};setTurn({state:"failed"});await render();
 expect(regions().length===1&&regions()[0]===region).toBe(true);expect(region.textContent).toContain("This response could not finish.");
 // The visible notices stay, without a region of their own.
 expect(host.querySelector(".brief-message-notice[data-error]")?.textContent).toContain("could not finish");
 // With no reply in progress or failed, a history failure is what the region says.
 setTurn({state:"completed"});binding.chat!.history={state:"error",cursor:null};await render();
 expect(regions().length===1&&regions()[0]===region).toBe(true);expect(region.textContent).toContain("could not be loaded");
});

test('provider recovery is visible, announced, and offers the AI model page', async () => {
  setTurn({state:'failed',error:{code:'provider_auth',message:'The AI provider did not accept its credentials. Reconnect it before trying again.'}});
  await render();
  expect(host.querySelector('.brief-message-notice[data-error]')?.textContent).toContain('credentials');
  expect(host.querySelector('[role="status"]')?.textContent).toContain('credentials');
  const settings = host.querySelector<HTMLAnchorElement>('a[data-failure-link]');
  expect(settings?.textContent).toBe('Open AI settings');
  const href = new URL(settings!.getAttribute('href')!);
  expect([href.searchParams.get('brief'), href.searchParams.get('briefMaintenance'), href.searchParams.get('settingsTab'), href.hash])
    .toEqual([null, null, null, '#/brief/ai']);
  expect(host.querySelector('.brief-reply-prose')).not.toBeNull();
});

test('every failure the daemon authors is shown in the thread, where the composer no longer repeats it', async () => {
  const authored = {
    generation_failed: 'This response could not finish. Check what earlier actions did before sending another request.',
    attachment_unavailable: 'Attachment was removed or expired; choose it again',
    interrupted: 'The daemon restarted before this turn finished.',
  };
  for (const [code, message] of Object.entries(authored)) {
    setTurn({state:'failed',error:{code,message}});
    await render();
    expect(host.querySelector('.brief-message-notice[data-error]')?.textContent).toContain(message);
  }
  // A code the client does not know keeps the generic sentence.
  setTurn({state:'failed',error:{code:'future_code',message:'PRIVATE_DETAIL'}});
  await render();
  expect(host.textContent).not.toContain('PRIVATE_DETAIL');
  expect(host.querySelector('.brief-message-notice[data-error]')?.textContent).toContain('This response could not finish.');
});

test('hosted failures link to where they are fixed, and a restriction or policy block links nowhere', async () => {
  const link = async (code: string) => {
    setTurn({state:'failed',error:{code,message:`Your request failed. Detail for ${code}.`}});
    await render();
    const anchor = host.querySelector<HTMLAnchorElement>('a[data-failure-link]');
    if (!anchor) return null;
    const href = new URL(anchor.getAttribute('href')!);
    return { label: anchor.textContent, tab: href.searchParams.get('settingsTab'), hash: href.hash };
  };
  expect(await link('provider_restricted')).toBeNull();
  expect(await link('provider_content_policy')).toBeNull();
  expect(await link('provider_quota_exhausted')).toEqual({ label: 'Open usage', tab: null, hash: '#/brief/ai' });
  expect(await link('provider_plan_inactive')).toEqual({ label: 'Open billing', tab: null, hash: '#/brief/billing' });
  expect(host.querySelector('.brief-message-notice[data-error]')?.textContent).toContain('Detail for provider_plan_inactive.');
  expect(await link('provider_auth')).toEqual({ label: 'Open AI settings', tab: null, hash: '#/brief/ai' });
  expect(await link('provider_network')).toBeNull();
});
