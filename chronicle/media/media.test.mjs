import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assignSpeakers, transcribe, diagnose, previewClip, subtitles} from './index.mjs';

async function scratch(t) {
  const dir=await mkdtemp(join(tmpdir(),'khuzoe-media-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('Plain text needs no Whisper, is never executed, preserves story details',async t=>{
  const dir=await scratch(t);
  const path=join(dir,'Un vecchio diario.txt');
  await writeFile(path,'\uFEFFDomani alle 6:30\r\n55 coperte\n');
  const {segments}=await transcribe({tracks:[{path}],settings:{whisper:'missing'}});
  assert.deepEqual(segments,[{start:0,end:0,speaker:'Testo',text:'Domani alle 6:30\n55 coperte'}]);
  const ctrl=new AbortController();
  ctrl.abort();
  await assert.rejects(transcribe({tracks:[{path}],signal:ctrl.signal}),{name:'AbortError'});
});

test('VTT and SRT preserve labels, offsets, overlaps and chronological order',async t=>{
  const dir=await scratch(t);
  const srt=join(dir,'guest.srt'), vtt=join(dir,'master.vtt');
  await writeFile(srt,'1\r\n00:01:02,200 --> 00:01:03,115\r\nSono\r\nqui.\r\n');
  await writeFile(vtt,'WEBVTT\n\n01:00.500 --> 01:04.040 align:start\n<v SPEAKER_00>Che cosa fate?</v>\n');
  const {segments}=await transcribe({tracks:[{path:srt,character:'Orion',offset:1},{path:vtt}],settings:{speakerMap:{SPEAKER_00:'DM'}}});
  assert.deepEqual(segments.map(s=>[s.start,s.speaker,s.text]),[[60.5,'DM','Che cosa fate?'],[63.2,'Orion','Sono qui.']]);
  assert.deepEqual(segments.map(s=>s.trackIndex), [1,0]);
  assert.equal(subtitles('00:00:11.0 --> 00:00:10.0\nbad').length,0);
});

test('Diarization retains uncertainty during overlaps and silence',()=>{
  const spans=[{start:0,end:5,speaker:'A'},{start:3,end:8,speaker:'B'}];
  const lines=[[0,2],[3,5],[6,8],[9,12]].map(([start,end])=>({start,end,text:'prova'}));
  assert.deepEqual(assignSpeakers(lines,spans).map(r=>r.speaker),['A','Voce non identificata','B','Voce non identificata']);
});

test('Missing tools and invalid source formats are actionable',async t=>{
  const dir=await scratch(t), path=join(dir,'a.wav'), bad=join(dir,'list.m3u8');
  await writeFile(path,''); await writeFile(bad,'');
  const settings={ffmpeg:join(dir,'assente.exe'),whisper:join(dir,'none.exe')};
  assert.equal((await diagnose(settings)).ffmpeg,false);
  await assert.rejects(transcribe({tracks:[{path}],directory:dir,settings}),/FFmpeg/);
  await assert.rejects(transcribe({tracks:[{path:bad}],directory:dir}),/Formato/);
  await assert.rejects(transcribe({tracks:[]}),/Seleziona/);
});

test('Verify a searchable PDF through the installed decoder',{skip:!process.env.CHRONICLE_TEST_PDF},async()=>{
  const {segments}=await transcribe({tracks:[{path:process.env.CHRONICLE_TEST_PDF}]});
  assert.equal(segments[0].speaker,'Pagina 1');
  assert.ok(segments[0].text.length);
});

test('Real FFmpeg, WAV excerpt, transcription, manual mapping fallback, clean up',{skip:!process.env.CHRONICLE_TEST_AUDIO},async t=>{
  const dir=await scratch(t), path=process.env.CHRONICLE_TEST_AUDIO;
  const fragment=await previewClip({path,start:0,end:1});
  assert.equal(fragment.toString('ascii',0,4),'RIFF');
  assert.equal(fragment.readUInt32LE(4),fragment.length-8);
  const {segments,warnings}=await transcribe({directory:dir,tracks:[{path}],settings:{diarization:true,python:join(dir,'missing.exe')}});
  assert.ok(segments.length);
  assert.equal(segments[0].speaker,'Voce non identificata');
  assert.match(warnings[0],/Pyannote/);
  assert.deepEqual(await readdir(dir),[]);
});
