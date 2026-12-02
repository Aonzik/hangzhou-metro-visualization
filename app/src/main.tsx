import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadData } from './data';
import './style.css';
const root = createRoot(document.getElementById('root')!);
root.render(<div className="boot">HZ / 正在载入本地图谱…</div>);
loadData()
  .then((data) =>
    root.render(
      <StrictMode>
        <App data={data} />
      </StrictMode>,
    ),
  )
  .catch((e: Error) =>
    root.render(
      <div className="boot error">
        <h1>本地数据未能载入</h1>
        <p>{e.message}</p>
        <p>请先运行数据与底图构建脚本，再启动本地预览。</p>
        <button onClick={() => location.reload()}>重试</button>
      </div>,
    ),
  );
