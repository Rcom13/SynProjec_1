import { safeRemoteHttps } from "./api-security";

const MAX_IMAGE_BYTES=20*1024*1024;
const IMAGE_TYPES=["image/jpeg","image/png","image/webp"];

type FetchLike=(input:string,init?:RequestInit)=>Promise<Response>;

export function bytesToBase64(buffer:ArrayBuffer){const bytes=new Uint8Array(buffer);let binary="";for(let start=0;start<bytes.length;start+=8192)binary+=String.fromCharCode(...bytes.subarray(start,start+8192));return btoa(binary)}

// Downloads a provider result image and returns it as a data URL. Every hop, including redirect
// targets, must be a public HTTPS address; signed query strings are allowed because providers
// such as Runway and Black Forest Labs only hand out signed result links.
export async function remoteImageAsDataUrl(value:string,fetchImpl:FetchLike=fetch){
  let current=value;let response:Response|null=null;
  for(let redirects=0;redirects<=3;redirects+=1){
    const safe=safeRemoteHttps(current);
    if(!safe)throw new Error("IMAGE_URL_UNSAFE");
    response=await fetchImpl(safe,{redirect:"manual",signal:AbortSignal.timeout(30000)});
    if(response.status<300||response.status>=400)break;
    const location=response.headers.get("location");if(!location)throw new Error("IMAGE_REDIRECT_INVALID");
    current=new URL(location,safe).toString();
  }
  if(!response||response.status>=300&&response.status<400)throw new Error("IMAGE_REDIRECT_LIMIT");
  if(!response.ok)throw new Error("IMAGE_DOWNLOAD_FAILED");
  const mediaType=(response.headers.get("content-type")||"image/png").split(";")[0].trim().toLowerCase();
  if(!IMAGE_TYPES.includes(mediaType))throw new Error("IMAGE_FORMAT_INVALID");
  const declared=Number(response.headers.get("content-length")||0);if(Number.isFinite(declared)&&declared>MAX_IMAGE_BYTES)throw new Error("IMAGE_TOO_LARGE");
  const buffer=await response.arrayBuffer();
  if(buffer.byteLength>MAX_IMAGE_BYTES)throw new Error("IMAGE_TOO_LARGE");
  return`data:${mediaType};base64,${bytesToBase64(buffer)}`;
}

// Black Forest Labs returns its polling address with the task id in the query string.
export function safeBflPollingUrl(value:string){
  const safe=safeRemoteHttps(value);
  if(!safe)return null;
  const host=new URL(safe).hostname.toLowerCase();
  return host==="bfl.ai"||host.endsWith(".bfl.ai")?safe:null;
}
