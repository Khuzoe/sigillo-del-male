import PDFDocument from 'pdfkit';
import {existsSync} from 'node:fs';
const ink='#1c3339',wine='#813633',gold='#976332';

export function markdown(record){
  const sections=['# '+record.title,record.playedOn,record.teaser,record.party.join(' · ')];
  for(const s of record.scenes)sections.push('## '+s.title,s.text);
  sections.push('## Da dove ripartiamo',record.resume.where,record.resume.situation);
  for(const d of record.deadlines)sections.push('**'+d.when+' · '+d.title+'**',d.text);
  const leads=record.threads.filter(t=>['open','promise','hypothesis'].includes(t.kind));
  if(leads.length)sections.push('## Piste e impegni',leads.map(t=>'- '+t.text).join('\n'));
  return sections.filter(Boolean).join('\n\n');
}

export async function diary(record,campaignName){
  const doc=new PDFDocument({size:'A4',margin:52,bufferPages:true,info:{Title:record.title,Author:'Khuzoe Chronicle'}});
  const result=new Promise((resolve,reject)=>{
    const parts=[];
    doc.on('data',p=>parts.push(p)).on('end',()=>resolve(Buffer.concat(parts))).on('error',reject);
  });
  const georgia=existsSync('C:/Windows/Fonts/georgiab.ttf');
  const serif=georgia?'C:/Windows/Fonts/georgiab.ttf':'Times-Bold';
  const face=existsSync('C:/Windows/Fonts/segoeui.ttf')?'C:/Windows/Fonts/segoeui.ttf':'Helvetica';
  const write=(text,size,color=ink,font=face,gap=9)=>{
    if(!text)return;
    doc.font(font).fontSize(size).fillColor(color).text(text,{width:491,lineGap:2});
    doc.y+=gap;
  };
  const entry=(title,body)=>{
    const h=doc.font(serif).fontSize(13).heightOfString(title,{width:491,lineGap:2})+doc.font(face).fontSize(11).heightOfString(body,{width:491,lineGap:2})+24;
    if(doc.y+Math.min(h,690)>780)doc.addPage();
    write(title,13,wine,serif,3);write(body,11,ink,face,15);
  };
  write(campaignName.toUpperCase()+'   /   '+record.playedOn.split('-').reverse().join(' · '),10,gold,'Helvetica-Bold',18);
  write(record.title,26,ink,serif);
  write(record.teaser,13);write(record.party.join('   /   '),10,gold,'Helvetica-Bold',25);
  for(const scene of record.scenes)entry(scene.title,scene.text);
  if(doc.y>580)doc.addPage();
  write('Da dove ripartiamo',19,ink,serif);
  entry(record.resume.where||'Ultima scena',record.resume.situation);
  for(const d of record.deadlines)entry([d.when,d.title].filter(Boolean).join(' · '),d.text);
  const labels={open:'Questione aperta',promise:'Promessa',hypothesis:'Ipotesi'};
  const leads=record.threads.filter(t=>Object.hasOwn(labels,t.kind));
  if(leads.length){
    if(doc.y>670)doc.addPage();
    write('Piste e impegni',19,ink,serif,14);
    for(const t of leads){
      const label=[labels[t.kind],t.topic&&t.topic!==t.text?t.topic:t.by].filter(Boolean).join(' · ');
      const caption=label+'   /   ';
      const height=doc.font(face).fontSize(10.5).heightOfString(caption+t.text,{width:491,lineGap:2});
      if(doc.y+Math.min(height+15,670)>777)doc.addPage();
      doc.font(face).fontSize(10.5).fillColor(wine).text(caption,{continued:true,width:491,lineGap:2});
      doc.fillColor(ink).text(t.text,{width:491,lineGap:2});
      doc.y+=10;
    }
  }
  const count=doc.bufferedPageRange().count;
  for(let i=0;i<count;i++){
    doc.switchToPage(i);
    doc.page.margins.bottom=0;
    doc.moveTo(52,801).lineTo(543,801).lineWidth(.6).stroke('#d7c8b3');
    doc.font('Helvetica-Bold').fontSize(8).fillColor(gold).text('KHUZOE   /   CHRONICLE',52,811,{lineBreak:false});
    doc.text((i+1)+'   /   '+count,485,811,{width:58,align:'right',lineBreak:false});
  }
  doc.end();
  return result;
}
