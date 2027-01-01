// Parse only labelled cumulative daily metrics. Missing fields remain missing.
const invalid=()=>{throw Error('INVALID')}
const check=ok=>{if(!ok)invalid()}
export function parseReport(raw){
 if(typeof raw!=='string'||!raw.trim()||raw.length>4096)invalid()
 let line=raw.normalize('NFKC').toLowerCase()
 .replace(/час(?:а|ов|ы)?|соат(?:лар)?|hours?|часики/gu,' hours ')
 .replace(/[еёсамиот]/gu,c=>({'е':'e','ё':'e','с':'c','а':'a','м':'m','и':'i','о':'o','т':'t'})[c])
 .replace(/\b(?:ecc\s*(?:to|в|→|->)\s*)?(?:me+t|mit)\b/g,'meet')
 .replace(/(\d)\s*(?:ч|h)(?=$|[^\p{L}])/gu,'$1 h')
 // Common trailing unit in "Часы 6 ч".
 .replace(/(hours\s*[:=]?\s*\d+(?:[.,:]\d+)?)\s+h\b/g,'$1')
 const matches=Array.from(line.matchAll(/(?<![\p{L}\d])(ecc|meet|ea|hours|h|ч)(?!\p{L})/gu))
 const values={}
 for(let i=0;i<matches.length;i++){
   const m=matches[i], key=['hours','h','ч'].includes(m[1])?'h':m[1]
   let s=line.slice(m.index+m[0].length,matches[i+1]?.index).trim().replace(/^[:=]\s*/,'')
   if(!s)continue
   if(/^[-–—]\s+\d/.test(s))s=s.replace(/^[-–—]\s+/,'')
   const token=s.match(/^([-–—]|\d+(?:[.,:]\d+)?)(?=$|[\s,;|/•.!✅])/u)?.[1]
   if(!token){if(/^[\d+\-–—]/.test(s))invalid();continue}
   let v
   if(/^[-–—]$/.test(token))v=0
   else if(token.includes(':')){
    const [h,min]=token.split(':')
    check(key==='h'&&min.length===2&&Number(min)<60)
    v=Math.round((Number(h)+Number(min)/60)*100)/100
   }else v=Number(token.replace(',','.'))
   check(Number.isFinite(v)&&v>=0&&(key==='h'?v<=24&&Math.round(v*100)/100===v:Number.isSafeInteger(v)&&v<=100000))
   if(Object.hasOwn(values,key))invalid()
   values[key]=v
 }
 check(Object.keys(values).length>0)
 return values
}
