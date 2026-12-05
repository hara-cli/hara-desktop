import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "vite";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";

test("reply bar renders literal text, jump only when explicitly allowed, and three excerpt-free placeholders",async()=>{
  const vite=await createServer({configFile:false,appType:"custom",server:{middlewareMode:true,watch:null,hmr:false,ws:false},esbuild:{jsx:"automatic"},optimizeDeps:{noDiscovery:true,include:[]}});
  try{
    const {WorkspaceReplyBar}=await vite.ssrLoadModule("/src/WorkspaceReplyBar.tsx");
    const render=props=>renderToStaticMarkup(React.createElement(WorkspaceReplyBar,{locale:"en",colleague:"Fixture colleague",...props}));
    const ref={state:"available",messageId:"fixture",sourceRole:"assistant",preview:"**literal** <script>not markup</script>",truncated:true};
    const jump=render({reference:ref,onJump(){}});
    assert.match(jump,/<button/);assert.match(jump,/\*\*literal\*\*/);assert.match(jump,/&lt;script&gt;/);assert.doesNotMatch(jump,/<script>|<strong>/);
    assert.match(jump,/…/);
    const earlier=render({reference:ref,earlier:true});
    assert.doesNotMatch(earlier,/<button/);assert.match(earlier,/hd-reply-earlier/);
    const draft=render({reference:ref,onCancel(){}});assert.match(draft,/hd-reply-cancel/);assert.match(draft,/Fixture colleague/);
    const unloaded=render({reference:ref,notLoaded:true,onJump(){}});assert.doesNotMatch(unloaded,/<button/);assert.match(unloaded,/not in the loaded history/);
    assert.match(unloaded,/literal/);
    for(const [locale,text] of [["zh-Hant","回覆自己的訊息"],["zh-Hans","回复自己的消息"],["en","Reply to your own message"]]){
      const self=render({locale,reference:{...ref,sourceRole:"user"},onCancel(){}});assert.ok(self.includes(text));
    }
    const placeholders=["removed","access_revoked","unavailable"].map(reason=>render({reference:{state:"unavailable",reason}}));
    assert.equal(new Set(placeholders).size,3);
    for(const html of placeholders){assert.match(html,/role="status"/);assert.doesNotMatch(html,/Fixture colleague|literal|hd-reply-preview|<button/);}
  }finally{await vite.close();}
});
