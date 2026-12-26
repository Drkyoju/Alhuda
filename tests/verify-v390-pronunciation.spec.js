// A single read-only production check. This draft does not ship on main.
// No recordings are published. The recognizer runs on the Actions runner.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const samples = [["شِرْكٌ بِاللَّهِ","مِنَ الشِّرْكِ بِاللَّهِ","الشِّرْكُ بِاللَّهِ","الشِّرْكُ","شِرْكٌ أَكْبَرُ"],["فَاحِشَةُ الزِّنَا","ارْتِكَابُ الزِّنَا","الْوُقُوعُ فِي الزِّنَا","ذَنْبُ الزِّنَا","الزِّنَا"],["بِأَدَاءِ الزَّكَاةِ","ثَلَاثَ سَنَوَاتٍ","ثَلَاثَةَ أَعْوَامٍ","جَائِزْ","هُوَ جَائِزٌ"],["اللَّعِبُ وَاللَّهْوُ","اللَّعِبُ وَالتَّرْفِيهُ","الشِّرْكُ الْأَصْغَرُ","الشِّرْكُ الْأَكْبَرُ","مِنْ أَنْوَاعِ الشِّرْكِ"],["إِنَّ الرُّقَى وَالتَّمَائِمَ وَالتِّوَلَةَ شِرْكٌ","وَصَفَهَا بِالشِّرْكِ","أَنَّهَا مِنَ الشِّرْكِ","مَا الْحُكْمُ الْوَارِدُ فِي حَدِيثِ ابْنِ مَسْعُودٍ عَنِ الرُّقَى وَالتَّمَائِمِ وَالتِّوَلَةِ","شِرْكٌ بِاللَّهِ"]];

test('secondary Arabic speech check of public v390 quiz prompts',async({request})=>{
  test.skip(process.env.GITHUB_HEAD_REF!=='qa/v390-spoken-arabic' || process.env.GITHUB_RUN_ATTEMPT!=='1');
  test.setTimeout(540000);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'alhuda-voice-'));
  const run=(cmd,args,env={})=>execFileSync(cmd,args,{cwd:dir,stdio:'inherit',timeout:200000,env:{PATH:process.env.PATH,HOME:dir,OMP_NUM_THREADS:'3',HF_HUB_DISABLE_XET:'1',HF_HUB_DISABLE_TELEMETRY:'1',HF_HUB_DOWNLOAD_TIMEOUT:'90',...env}});
  try {
    run('python3',['-m','venv','env']);
    run('env/bin/pip',['install','--disable-pip-version-check','-q','faster-whisper==1.2.1','miniaudio>=1.64,<2']);
    run('env/bin/python',['-c','import numpy, miniaudio; assert miniaudio.SampleFormat.FLOAT32; from faster_whisper import WhisperModel; WhisperModel("small",device="cpu",compute_type="int8",cpu_threads=3)']);
    const rows=[];
    for(const [i,fields] of samples.entries()){
      for(const [j,text] of fields.entries()){
        const id=i+'_'+j;
        const res=await request.post('https://alhuda-zi6bbd.cranl.net/api/tts',{data:{text,speed: i===4 && j===3?1.08:1.12},timeout:28000});
        expect(res.status(),id).toBe(200);
        expect(res.headers()['x-tts-voice']).toBe('7f6ed586aa064506b2d1a5ab0d071727');
        const bytes=await res.body();
        expect(bytes.length).toBeGreaterThan(900);
        fs.writeFileSync(path.join(dir,id+'.mp3'),bytes);
        rows.push({id,text});
      }
    }
    fs.writeFileSync(path.join(dir,'rows.json'),JSON.stringify(rows));
    run('env/bin/python',['-c',[
      'from faster_whisper import WhisperModel',
      'import json, re, miniaudio, numpy as np',
      'm=WhisperModel("small",device="cpu",compute_type="int8",cpu_threads=3,local_files_only=True)',
      'for item in json.load(open("rows.json")):',
       '    pcm=np.asarray(miniaudio.decode_file(item["id"]+".mp3",output_format=miniaudio.SampleFormat.FLOAT32,nchannels=1,sample_rate=16000).samples,dtype=np.float32)',
      '    seg,info=m.transcribe(pcm,language="ar",beam_size=4,condition_on_previous_text=False,temperature=0,vad_filter=False)',
      '    text=" ".join(s.text for s in seg).strip()',
      '    print("ASR",item["id"],round(info.duration,2),re.sub("[ً-ْٰ]","",item["text"]),"|",re.sub("[^ء-يً-ْٰ٠-٩0-9 ]","",text)[:180],flush=True)'
    ].join('\n')]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
