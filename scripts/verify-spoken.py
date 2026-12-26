"""Read-only pass on public Arabic lesson fields. Audio stays in runner memory."""
import sys, os, json, re, time, urllib.request, urllib.error, threading, queue
from difflib import SequenceMatcher
import numpy as np
import miniaudio
from faster_whisper import WhisperModel
idx,count=map(int,sys.argv[1:])
data=json.load(open('inventory.json'))
base='https://alhuda-zi6bbd.cranl.net/api/'
def out(tag,row):
    print(tag,json.dumps(row,ensure_ascii=False,separators=(',',':')),flush=True)
ids=list(range(idx,len(data['items']),count))
out('META',[idx,count,len(ids),data['sha']])
for n in ids:out('FIELD',[n,*data['items'][n]])
for i,row in enumerate(data['entries']):
    if i%count==idx:out('LINK',[i,*row])
known={tuple(x[1:]) for x in json.load(open('previous.json'))['items']}
recheck={tuple(t) for t in json.load(open('review-fields.json'))}
ids=[n for n in ids if tuple(data['items'][n][1:]) not in known or tuple(data['items'][n][1:]) in recheck]
out('DELTA',ids)
try:
    model=WhisperModel("medium",device="cpu",compute_type="int8",cpu_threads=3)
    out("ENGINE",["medium"])
except Exception:
    model=WhisperModel("small",device="cpu",compute_type="int8",cpu_threads=3)
    out("ENGINE",["small"])
def request(s,speed):
    if speed:
        body={'text':s}
        if speed!=1.08:body['speed']=speed
        req=urllib.request.Request(base+'tts',data=json.dumps(body).encode(),headers={'Content-Type':'application/json'})
    else:
        surah,ayah=s.split(':')
        req=urllib.request.Request(base+'quran-audio?surah='+surah+'&ayah='+ayah+'&reciter=hudhaify')
    with urllib.request.urlopen(req,timeout=35) as r:
        h=r.headers
        if speed:
            src=h.get('X-TTS-Provider')
            assert h.get('X-TTS-Voice')=='7f6ed586aa064506b2d1a5ab0d071727','voice'
            assert [src,h.get('X-TTS-Model')] in [['fish','s3-pro'],['fish-lemma-clip','lemma-clip']],'model'
            if src=='fish' and speed!=1.08: assert h.get('X-TTS-Speed')==str(speed),'pace'
        else:
            src=h.get('X-Quran-Reciter')
            assert src=='hudhaify','reciter'
        b=r.read()
    pcm=np.asarray(miniaudio.decode(b,output_format=miniaudio.SampleFormat.FLOAT32,nchannels=1,sample_rate=16000).samples,dtype=np.float32).copy()
    assert len(pcm)>2700 and np.isfinite(pcm).all() and np.max(np.abs(pcm))>.005,'silent'
    return src,pcm
def bare(t):
    return re.sub('[^ء-ي]','',t.replace('ـ','').translate(str.maketrans('إأآٱىةؤئ','اااايهوي')))
def transcript(pcm,beam):
    chunks,_=model.transcribe(pcm,language='ar',beam_size=beam,condition_on_previous_text=False,temperature=0,vad_filter=False)
    return ' '.join(c.text.strip() for c in chunks).strip()[:600]
q=queue.Queue(6)
def produce():
    last=0
    failed=0
    for n in ids:
        s,speed,final=data['items'][n]
        errors=[]
        for retry in range(4):
            time.sleep(max(0,3.25-(time.monotonic()-last)))
            last=time.monotonic()
            try:
                src,pcm=request(s,speed)
                q.put((n,src,pcm,errors))
                failed=0
                break
            except Exception as e:
                code=getattr(e,'code',None)
                errors.append(code or (str(e)[:20] if isinstance(e,AssertionError) else type(e).__name__))
                if code in (401,402,403) or (code==502 and re.search(r'credit|balance|payment|quota|insufficient',e.read(600).decode('utf8','ignore'),re.I)):
                    out('HALT',[n,errors]);q.put(None);return
                if retry<3:time.sleep((18 if code==429 else 3)*(retry+1))
        else:
            out('FAIL',[n,errors]);failed+=1
            if failed>=3:break
    q.put(None)
time.sleep(idx*.45)
threading.Thread(target=produce,daemon=True).start()
done=0
while True:
    item=q.get()
    if item is None:break
    n,src,x,errors=item
    final=data['items'][n][2]
    active=np.flatnonzero(np.abs(x)>.018)
    start,end=(active[0],active[-1]+1) if len(active) else (0,len(x))
    a=transcript(x,3)
    b=''
    if bare(final)!=bare(a):
        b=transcript(np.pad(x[max(0,start-1500):end+1500],(5600,7400)),5)
    out('READ',[n,src,round(len(x)/16000,3),round(float(np.max(np.abs(x))),3),round(float(np.sqrt(np.mean(x*x))),4),round((end-start)/16000,3),a,b,errors])
    done+=1
out('DONE',[idx,done,len(ids)])
assert done==len(ids)
