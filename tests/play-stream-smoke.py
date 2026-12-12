"""Run against a locally built Host DLL on two ephemeral loopback ports only.

Usage from anywhere: python3 tests/play-stream-smoke.py [path-to-Host.dll]
"""
from http.client import HTTPConnection
import base64,json,os,secrets,socket,struct,subprocess,sys,tempfile,time
from pathlib import Path
root=Path(__file__).resolve().parents[1]
dll=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else root/'src/StellarTool.Host/bin/Release/net8.0/StellarTool.Host.dll'
if not dll.is_file():raise SystemExit('Build Host Release first or pass its compiled DLL')
with tempfile.TemporaryDirectory(prefix='stellar-host-play-smoke-') as tmp:
    reservations=[socket.socket() for _ in range(2)]
    for s in reservations:s.bind(('127.0.0.1',0))
    management,display=(s.getsockname()[1] for s in reservations)
    cfg={'server':{'host':'127.0.0.1','managementPort':management,'displayPort':display}}
    (Path(tmp)/'config.json').write_text(json.dumps(cfg)); token=secrets.token_hex(32)
    (Path(tmp)/'bridge-token.txt').write_text(token)
    for s in reservations:s.close()
    proc=subprocess.Popen(['dotnet',str(dll)],env={**os.environ,'STELLAR_TOOL_HOME':tmp},stdout=subprocess.DEVNULL)
    clients=[]
    def http(port,path,data=None,credential=token,method=None):
        conn=HTTPConnection('127.0.0.1',port,timeout=2)
        conn.request(method or ('GET' if data is None else 'POST'),path,None if data is None else json.dumps(data),{'Content-Type':'application/json','X-Stellar-Token':credential})
        res=conn.getresponse();ret=res.status,dict(res.getheaders()),res.read();conn.close();return ret
    def ws(port,origin=None):
        s=socket.create_connection(('127.0.0.1',port),timeout=2);clients.append(s);f=s.makefile('rb')
        s.sendall((f'GET /api/play-stream HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nOrigin: {origin or f"http://127.0.0.1:{port}"}\r\n\r\n').encode())
        code=f.readline().split()[1]
        while f.readline() not in (b'\r\n',b''):pass
        return code,f
    def read(f):
        h=f.read(2);assert h and h[0]==0x81,h
        n=h[1]&127
        if n==126:n=struct.unpack('!H',f.read(2))[0]
        if n==127:n=struct.unpack('!Q',f.read(8))[0]
        return json.loads(f.read(n))
    def next_matching(f,condition):
        for _ in range(12):
            r=read(f)
            if condition(r):return r
        raise ValueError('matching expected frame not received')
    def packet(sequence,**changes):
        newest=sequence/10
        p=dict(schemaVersion=1,source='game-judgement',session='a'*32,epoch=1,available=True,
               time=newest,sequence=sequence,overwritten=0,producerAgeMs=0,
               events=[dict(sequence=i,noteIndex=i,timing=14 if i==7 else 7,scoreType=0,gameTime=i/10,autoPlay=False)
                       for i in range(max(1,sequence-4),sequence+1)])
        p.update(changes)
        return p
    try:
        for i in range(600):
            if proc.poll() is not None:raise RuntimeError('Host exited during startup')
            try:
                if http(display,'/api/health')[0]==200:break
            except OSError:time.sleep(.05)
        else:raise ValueError('host failed to start')
        # The same instance handles existing display URLs, live controls and Replay.
        defaults=json.loads(http(management,'/api/config')[2])
        assert defaults['taiko']['showGauge'] and defaults['taiko']['judgePadding']==4
        defaults['taiko'].update(showGauge=False,bpmSize=92,judgePadding=60)
        assert http(management,'/api/config',defaults,method='PUT')[0]==200
        assert json.loads(http(display,'/api/config')[2])['taiko']==defaults['taiko']
        command='/api/taiko-celebration'
        assert http(display,command,{'variant':'FC'})[0]==403
        assert http(management,command,{'variant':'Unknown'})[0]==400
        for variant in ['FC','FC+','AP','AP+']:
            response=http(management,command,{'variant':variant})
            assert response[0]==200
            overlay=json.loads(http(display,'/api/state?light=1&celebration=1')[2])['manualCelebration']
            assert overlay['id']==json.loads(response[2])['id'] and overlay['variant']==variant
        assert 'manualCelebration' not in json.loads(http(display,'/api/state')[2])
        envelope=dict(origin='https://127.0.0.1:1',code='a'*64,record=dict(id='b'*32,reason='result'))
        assert http(display,'/api/replay-ingest',envelope)[0]==403
        assert http(management,'/api/replay-ingest',envelope,credential='bad')[0]==403
        assert http(management,'/api/replay-ingest',envelope)[0]==200
        queued=list((Path(tmp)/'replay').glob('*.json'))
        assert len(queued)==1 and json.loads(queued[0].read_text())==envelope['record']
        assert ws(display,'http://example.invalid')[0]==b'403'
        sockets=[ws(display) for _ in range(7)];assert all(status==b'101' for status,_ in sockets)
        assert http(display,'/api/play-ingest',packet(1))[0]==403
        assert http(management,'/api/play-ingest',packet(1),credential='invalid')[0]==403
        assert http(management,'/api/play-ingest',packet(1,padding='x'*100000))[0]==413
        assert http(management,'/api/play-ingest',packet(1,source='fabricated'))[0]==400
        samples=[]
        for seq in range(1,61):
            start=time.perf_counter_ns()
            r=http(management,'/api/play-ingest',packet(seq))
            assert r[0]==200,r
            for _,f in sockets:
                p=next_matching(f,lambda p:p['available'] and p['sequence']==seq)
                assert p['events'][-1]['noteIndex']==seq
                assert p['events'][-1]['timing']==(14 if seq==7 else 7)
                assert p['time']==seq/10 and p['ageMs']>=0,p
            samples.append((time.perf_counter_ns()-start)/1e6)
        # A new subscriber gets the current baseline; stale data then turns unavailable.
        status,f=ws(display);assert status==b'101'
        assert next_matching(f,lambda p:p['available'])['sequence']==60
        for _,f in sockets:
            p=next_matching(f,lambda p:not p['available']);assert p['events']==[]
        # Existing state URL/publisher is independent; WS does not post fake game state.
        assert not json.loads(http(display,'/api/state?light=1')[2])['connected']
        ordered=sorted(samples)
        print(f'60 synthetic verdict bursts × 7 WS clients; POST start → last local client p50 {ordered[29]:.2f}ms, p95 {ordered[56]:.2f}ms; guards, verdict fidelity, reconnect and stale fallback passed')
    finally:
        for s in clients:s.close()
        if proc.poll() is None:proc.terminate()
        try:proc.wait(timeout=5)
        except subprocess.TimeoutExpired:proc.kill();proc.wait()
    assert proc.returncode==0, f'Host shutdown returned {proc.returncode}'
