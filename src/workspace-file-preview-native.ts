import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { opaqueFileLinkId } from "./workspace-file-links.ts";
import { parsePreviewCandidate, parsePreviewReady, parsePreviewRef, type PreviewCandidate, type PreviewRef } from "./workspace-file-preview.ts";
import type { NativePreviewSession } from "./WorkspaceFilePreview.tsx";

/** Closed, native-only adapter. No caller is mounted on the production chat surface.
 * The renderer sends only a typed opaque ID and a display locale, never Target or Consent. */
export async function registerPreviewCandidate(candidate: PreviewCandidate): Promise<PreviewRef|null> {
  const parsed=parsePreviewCandidate(candidate);
  if (!parsed) return null;
  const ref=parsePreviewRef(await invoke("workspace_file_preview",{request:{action:"register",id:parsed.referenceId}}).catch(()=>null));
  return ref?.referenceId===parsed.referenceId && ref.format===parsed.format ? ref : null;
}

type NativeRequest={action:"open"|"close"|"cancel";id:string;locale?:string};
interface PreviewTransport {
  request(request:NativeRequest):Promise<unknown>;
  subscribe(handler:(payload:unknown)=>void):Promise<()=>void>;
}
const nativeTransport:PreviewTransport={
  request:request=>invoke("workspace_file_preview",{request}),
  subscribe:handler=>listen<unknown>("workspace-file-preview-invalidated",event=>handler(event.payload)),
};
export function nativePreviewSession(bindingId:string,ref:PreviewRef,locale:string,isCurrent:()=>boolean,
  transport:PreviewTransport=nativeTransport):NativePreviewSession {
  let serial=0, readyId:string|null=null, active=false;
  const handlers=new Set<()=>void>();
  let unlisten:(()=>void)|undefined, subscription:Promise<boolean>|undefined, listenerGeneration=0;
  const fire=()=>{++serial;active=false;readyId=null;for(const handler of handlers)handler();};
  const cancel=()=>{
    const id=readyId, wasActive=active; ++serial;active=false;readyId=null;
    if(!wasActive && !id) return;
    if(id) void transport.request({action:"close",id}).catch(()=>{});
    else void transport.request({action:"cancel",id:ref.referenceId}).catch(()=>{});
  };
  // The listener is installed before any open invoke. Late replies are fenced by
  // the same serial; invalidation never replays a request or preserves content.
  const subscribe=()=>{
    if(subscription) return subscription;
    const generation=++listenerGeneration;
    subscription=transport.subscribe(v=>{
      if(generation===listenerGeneration && v && typeof v==="object" && Object.keys(v).length===2
        && "bindingId" in v && "referenceId" in v
        && v.bindingId===bindingId && v.referenceId===ref.referenceId) fire();
    }).then(stop=>{
      if(generation!==listenerGeneration){stop();return false;}
      unlisten=stop;return true;
    },()=>false);
    return subscription;
  };
  return {
    async start(referenceId) {
      if(active || referenceId!==ref.referenceId || !opaqueFileLinkId(bindingId) || !isCurrent() || !handlers.size) return null;
      const stamp=++serial;active=true;
      if(!await subscribe() || serial!==stamp || !isCurrent()) {
        if(serial===stamp) cancel();
        return null;
      }
      const next=parsePreviewReady(await transport.request({action:"open",id:referenceId,locale}).catch(()=>null),ref.format);
      if(!next || serial!==stamp || !isCurrent()) {
        if(next) void transport.request({action:"close",id:next.previewId}).catch(()=>{});
        if(serial===stamp) cancel();
        return null;
      }
      readyId=next.previewId;
      return next;
    },
    close(id) { if(id===readyId) cancel(); },
    cancel,
    onInvalidated(handler) {
      handlers.add(handler);
      return ()=>{
        handlers.delete(handler);
        if(handlers.size===0){
          cancel();
          ++listenerGeneration;
          unlisten?.();unlisten=undefined;subscription=undefined;
        }
      };
    },
  };
}
