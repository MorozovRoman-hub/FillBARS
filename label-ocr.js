(function(){
'use strict';
const base = new URL('vendor/label/', location.href).href;
async function loadReader(){
    for(const src of ['tesseract.min.js','zxing/umd/index.min.js']){
        if(document.querySelector('script[src="'+base+src+'"]')) continue;
        await new Promise((resolve,reject)=>{
            const script=document.createElement('script');
            script.src=base+src;
            script.onload=resolve;
            script.onerror=()=>{script.remove();reject(new Error('Ошибка загрузки OCR'));};
            document.head.append(script);
        });
    }
    return Tesseract.createWorker('rus',1,{
        workerPath:base+'worker.min.js', workerBlobURL:false,
        corePath:base+'tesseract-core-simd-lstm.wasm.js',langPath:base,
        gzip:false,cacheMethod:'none'
    });
}
function clip(image,x,y,w,h,width){
    const c=document.createElement('canvas');
    c.width=Math.round(width);
    c.height=Math.round(h*width/w);
    const ctx=c.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='white';
    ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(image,x,y,w,h,0,0,c.width,c.height);
    return c;
}
function locate(img){
    if(img.height>img.width*4 || img.width>img.height*4) throw Error("Снимите этикетку целиком.");
    const c=clip(img,0,0,img.width,img.height,Math.min(img.width,2200));
    const {width:w,height:h}=c;
    const pixels=c.getContext('2d').getImageData(0,0,w,h).data;
    const rows=[];
    for(let y=0;y<h;y+=4){
        let edges=[];
        for(let x=3;x<w;x++){
            const i=4*(y*w+x)+1;
            if(pixels[i]-pixels[i-12]<-42 && x-(edges.at(-1)||0)>3) edges.push(x);
        }
        let start=0;
        for(let j=1;j<=edges.length;j++){
            if(j===edges.length||edges[j]-edges[j-1]>w*.026){
                if(j-start>=28 && j-start<=52) rows.push({x:edges[start],y,w:edges[j-1]-edges[start]});
                start=j;
            }
        }
    }
    if(!rows.length) throw Error('Не найден штрихкод. Снимите этикетку прямо и крупно.');
    const median=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
    const scale=img.width/w;
    const center=median(rows.map(r=>r.x)), span=median(rows.map(r=>r.w));
    const near=rows.filter(r=>Math.abs(r.x-center)<.07*span && Math.abs(r.w-span)<.12*span);
    if(!near.length)throw Error('Не удалось выделить штрихкод');
    const [x,y,size]=['x','y','w'].map(k=>median(near.map(r=>r[k]))*scale);
    if(size<160 || size>img.width*.55) throw Error("Снимите этикетку целиком и крупнее.");
    const part=(dx,dy,dw,dh,width)=>clip(img,x+dx*size,y+dy*size,dw*size,dh*size,width);
    return part;
}
function barcode(part){
    for(const width of [900,720,1100,550,1450]){
        const bar=part(-.06,-.12,1.14,.24,width);
        const bitmap=new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(bar)));
        const reader=new ZXing.Code128Reader();
        for(let y=1;y<bar.height;y+=3){
            try{
                const raw=reader.decodeRow(y,bitmap.getBlackRow(y,null)).getText();
                if(/^;7\d{14}$/.test(raw))return raw.slice(2);
                if(/^\d{14}$/.test(raw))return raw;
            }catch{}
        }
    }
    return '';
}
async function scan(worker,file){
    const img=await createImageBitmap(file);
    try{
        const part=locate(img);
        const id=barcode(part);
        const read=async(c,mode=11)=>{
            await worker.setParameters({tessedit_pageseg_mode:String(mode)});
            return (await worker.recognize(c)).data.text;
        };
        const text=await read(part(-.24,-.48,2.95,3.12,1850));
        const group=await read(part(1.24,-.56,1.15,.70,740),6);
        const donor=await read(part(1.26,.28,1.30,.35,930),6);
        const expiry=await read(part(-.13,2.1,1.29,.34,740),6);
        const production=await read(part(-.10,.59,1.27,.35,870),6);
        const donation=await read(part(1.15,.65,1.46,.60,960),6);
        const quarantineText=await read(part(1.14,.65,1.44,.40,720),6);
        const suffix=await read(part(.90,-.35,.17,.13,140),6);
        const product = await read(part(-.2,.9,1.38,.47,1030),6);
        let red = null;
        if (/эритроцит(?:ар)?ная\s+взвесь/i.test(product+'\n'+text)) {
            // Regions are relative to the main barcode, in units of its width.
            red = {
                product,
                groups: [await read(part(1.28,-.35,.53,.32,380),6),
                         await read(part(1.30,-.34,.52,.32,520),6)],
                phenotype: await read(part(1.31,.2,.91,.16,650),6),
                kell: await read(part(2.07,.445,.38,.16,280),6),
                codes: [await read(part(1.84,.59,.49,.135,385),7),
                        await read(part(1.84,.59,.49,.135,420),7)],
                volume: await read(part(.5,1.57,.57,.21,480),6),
                dates: [await read(part(-.18,2.035,1.2,.23,990),6),
                        await read(part(.13,2.065,.81,.19,620),6),
                        await read(part(.08,2.045,.93,.22,720),6)]
            };
        }
        return parseLabel({red,quarantineText,text,group,donor,expiry,production,donation,suffix,id});
    }finally{img.close()}
}
function dateOf(text){
    const m=text.match(/\b(\d{2})[ .\/-]+(\d{2})[ .\/-]+(20\d{2})\b/);
    if(!m)return '';
    const iso=m[3]+'-'+m[2]+'-'+m[1];
    const d=new Date(iso);
    return Number.isFinite(+d)&&d.toISOString().startsWith(iso)?iso:'';
}
function parseCommon({quarantineText,text,group,donor,expiry,production,donation,suffix,id}){
    const printed=text.match(/\b(\d{6})\s*(\d{6})\b/);
    const prefix=printed?printed[1]+printed[2]:'';
    const tail=suffix.match(/\b\d{2}\b/)?.[0]||'';
    const conflict=!!id&&((!!prefix&&!id.startsWith(prefix))||(!!tail&&!id.endsWith(tail)));
    const number=conflict?'':id||(prefix&&tail?prefix+tail:'');
    const code=donor.match(/\b\d{9}\b/)?.[0]||'';
    const abo=group.match(/(?:^|\s)([АA][ВB]|[ВB]|[АA]|[0ОO])(?=[(ИІI])/m)?.[1]?.replace('А','A').replace('В','B').replace(/[0О]/,'O');
    const rh=/положительн/i.test(group)?'Rh(+)':/отрицательн/i.test(group)?'Rh(-)':'';
    // The source blood volume and preservative amount also use ml.
    const vol=[...new Set(Array.from(text.matchAll(/^\s*(\d{3})\s*мл/gim),m=>m[1]))];
    const quarantine=quarantineText.match(/арантинизировано\s+120\s*суток[^\d]*(\d{2}\.\d{2}\.20\d{2})/i);
    const collected=dateOf(donation), made=dateOf(production);
    return {
        id,conflict,printed:[prefix,tail].filter(Boolean).join(' '),
        values:{
            componentName:/плазма/i.test(text)&&/мороженная/i.test(text)?'Свежезамороженная плазма':'',
            componentUnitNumber:number, componentVolume:vol.length===1?vol[0]:'',
            donorAbo:({A:'A(II)',B:'B(III)',O:'O(I)',AB:'AB(IV)'})[abo]||'',donorRh:rh,
            donorAntigens:/[КK]\s*-?\s*\(отр\.?\)/i.test(donor+' '+text)?'K− (отр.)':'',
            collectionDate:collected&&made&&collected!==made?'':collected||made,
            expirationDate:dateOf(expiry),
            componentDetails:quarantine&&dateOf(quarantine[1])?'Карантинизировано 120 суток ('+quarantine[1]+')':'',
            donorOrganization:/КСПК/i.test(production+text)&&/Амуре/i.test(production+text)?'КГБУЗ «КСПК» Комсомольский-на-Амуре отдел':'',
            componentNotes:code?'Код донора '+code:''
        }
    };
}
function consistent(items, minimum=1) {
    const found = items.filter(Boolean);
    return found.length >= minimum && new Set(found).size === 1 ? found[0] : '';
}
function phenotype(line) {
    // Preserve case and signs. OCR sometimes reads D as 0 in this fixed sequence.
    const m = line.replace(/[−–—]/g,'-').match(/[СC]\s*([+-])\s*[сc]\s*([+-])\s*[D0]\s*([+-])\s*[ЕE]\s*([+-])\s*[еe]\s*([+-])/);
    return m ? ['C','c','D','E','e'].map((a,i)=>a+m[i+1]).join('') : '';
}
function parseLabel(data) {
    const result = parseCommon(data);
    const {red,text,group,expiry} = data;
    if (!red) return result;
    const v = result.values;
    v.componentName = v.componentName ? '' : 'Эритроцитарная взвесь';
    v.componentDetails = /удал[её]нным\s+лейкотромбоцитным\s+слоем/i.test(red.product)
        ? 'с удалённым лейкотромбоцитным слоем' : '';
    const code = consistent(red.codes.map(line=>line.match(/\b\d{9}\b/)?.[0]),2);
    v.componentNotes = code ? 'Код донора '+code : '';
    const letters = consistent(red.groups.map(line=>line.match(/(?:^|[^А-ЯA-Z0-9])([АA][ВB]|[ВB]|[АA]|[0ОO])\s*[(]/m)?.[1]
        ?.replace('А','A').replace('В','B').replace(/[0О]/,'O')));
    v.donorAbo = ({A:'A(II)',B:'B(III)',O:'O(I)',AB:'AB(IV)'})[letters] || '';
    const rh = group+'\n'+text;
    const positive = /положительн/i.test(rh), negative = /(?:Rh|Ви|ВН|КН)\s*отрицательн/i.test(rh);
    v.donorRh = positive === negative ? '' : positive ? 'Rh(+)' : 'Rh(-)';
    const antigens = consistent([phenotype(text),phenotype(red.phenotype)],2);
    const kell = /[КK]\s*-\s*\(отр/i.test(red.kell) ? 'K− (отр.)' : '';
    v.donorAntigens = [antigens,kell].filter(Boolean).join(', ');
    const ml = red.volume.match(/\b(\d{3})\s*м[лп]/i)?.[1];
    v.componentVolume = consistent([v.componentVolume,ml]);
    const dates = red.dates.map(line=>dateOf(line.replace(/\b(\d{2})(\d{2})\s+(20\d{2})\b/,'$1.$2.$3')));
    v.expirationDate = consistent(dates,2);
    result.dateWarning = !v.expirationDate || Boolean(dateOf(expiry) && dateOf(expiry)!==v.expirationDate);
    return result;
}
globalThis.FillBarsLabelOCR={loadReader,scan,parseLabel};
})();
