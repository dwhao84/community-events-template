// Removes metadata (GPS position, capture time, camera model, captions) from JPEG, PNG and WebP without re-encoding the picture.
// Only the EXIF orientation survives, because phones store photos sideways and rely on it.
const ascii=(b,i,n)=>String.fromCharCode(...b.subarray(i,i+n));
function concat(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;}
function orientationOf(b){
 if(ascii(b,0,6)==='Exif\0\0')b=b.subarray(6);if(b.length<14)return 1;
 const order=ascii(b,0,2),le=order==='II';if(!le&&order!=='MM')return 1;
 const d=new DataView(b.buffer,b.byteOffset,b.byteLength),ifd=d.getUint32(4,le);if(ifd+2>b.length)return 1;
 for(let n=d.getUint16(ifd,le),i=ifd+2;n>0&&i+12<=b.length;n--,i+=12)if(d.getUint16(i,le)===0x0112){const v=d.getUint16(i+8,le);return v>=1&&v<=8?v:1;}
 return 1;
}
// Big-endian TIFF with one IFD entry: Orientation.
const orientationTIFF=v=>new Uint8Array([77,77,0,42,0,0,0,8,0,1,1,18,0,3,0,0,0,1,0,v,0,0,0,0,0,0]);
function stripJPEG(b){
 const parts=[b.subarray(0,2)];let i=2;
 while(i<b.length){
  if(b[i]!==255){i=b.indexOf(255,i);if(i<0)break;}
  while(b[i]===255)i++;const marker=b[i++];if(marker===undefined)break;
  if(marker===0||marker===1||marker>=208&&marker<=215)continue;
  // Everything after the end marker (e.g. the video of a motion photo) is dropped.
  if(marker===217){parts.push(new Uint8Array([255,217]));break;}
  if(i+2>b.length)break;const len=b[i]<<8|b[i+1];if(len<2||i+len>b.length)break;
  const body=b.subarray(i+2,i+len),app=marker>=224&&marker<=239;
  const keep=!app&&marker!==254||marker===224&&ascii(body,0,4)==='JFIF'||marker===226&&ascii(body,0,11)==='ICC_PROFILE'||marker===238&&ascii(body,0,5)==='Adobe';
  if(keep)parts.push(new Uint8Array([255,marker]),b.subarray(i,i+len));
  else if(marker===225&&ascii(body,0,4)==='Exif'){const v=orientationOf(body);if(v>1)parts.push(new Uint8Array([255,225,0,34,69,120,105,102,0,0]),orientationTIFF(v));}
  i+=len;
  if(marker===218){ // compressed data runs until the next real marker
   const start=i;for(;;){i=b.indexOf(255,i);if(i<0||i+1>=b.length){i=b.length;break;}const m=b[i+1];if(m===0||m>=208&&m<=215)i+=2;else if(m===255)i++;else break;}
   parts.push(b.subarray(start,i));
  }
 }
 return concat(parts);
}
const pngMeta=['eXIf','tEXt','zTXt','iTXt','tIME'];
function stripPNG(b){
 const parts=[b.subarray(0,8)],d=new DataView(b.buffer,b.byteOffset,b.byteLength);let i=8;
 while(i+12<=b.length){const end=i+12+d.getUint32(i),type=ascii(b,i+4,4);if(end>b.length)break;if(!pngMeta.includes(type))parts.push(b.subarray(i,end));i=end;if(type==='IEND')break;}
 return concat(parts);
}
function stripWebP(b){
 const chunks=[],d=new DataView(b.buffer,b.byteOffset,b.byteLength),limit=Math.min(b.length,8+d.getUint32(4,true));let i=12,orientation=1;
 while(i+8<=limit){
  const type=ascii(b,i,4),size=d.getUint32(i+4,true),end=i+8+size;if(end>limit)break;
  if(type==='EXIF')orientation=orientationOf(b.subarray(i+8,end));
  else if(['VP8 ','VP8L','VP8X','ALPH','ANIM','ANMF','ICCP'].includes(type)){chunks.push(b.slice(i,end));if(size%2)chunks.push(new Uint8Array(1));}
  i=end+size%2;
 }
 const x=chunks[0]&&ascii(chunks[0],0,4)==='VP8X'?chunks[0]:null;
 if(x){x[8]&=~12;if(orientation>1){x[8]|=8;chunks.push(new Uint8Array([69,88,73,70,26,0,0,0]),orientationTIFF(orientation));}}
 const body=concat(chunks),head=new Uint8Array(12);head.set(b.subarray(0,12));new DataView(head.buffer).setUint32(4,body.length+4,true);
 return concat([head,body]);
}
export function stripMetadata(b){
 if(b[0]===255&&b[1]===216)return stripJPEG(b);
 if(b[0]===137&&ascii(b,1,3)==='PNG')return stripPNG(b);
 if(b.length>=12&&ascii(b,0,4)==='RIFF'&&ascii(b,8,4)==='WEBP')return stripWebP(b);
 return b;
}
// R2 objects stored through putImage are marked; older ones, and covers uploaded with wrangler, are cleaned each time they are served.
export async function putImage(bucket,key,bytes,mime){const clean=stripMetadata(bytes);await bucket.put(key,clean,{httpMetadata:{contentType:mime},customMetadata:{stripped:'1'}});return clean.length;}
export async function cleanBody(object){return object.customMetadata?.stripped==='1'?object.body:stripMetadata(new Uint8Array(await new Response(object.body).arrayBuffer()));}
