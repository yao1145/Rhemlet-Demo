import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { initialLanguage, localizedLink, rememberLanguage } from '../ui/language';
import { WaveDemo } from './WaveDemo';
import { Brand } from '../ui/Brand';
import './home.css';
import '../ui/night.css';

const github = 'https://github.com/yao1145/Rhemlet';
const contact = 'tamarraelsheikh377@gmail.com';
const examples = [
  {
    id: 'classroom',
    en: ['Fourier series', 'Add sine waves one by one and watch a square wave take shape.'],
    zh: ['傅里叶级数', '逐项叠加正弦波，看看平滑的曲线如何逼近方波。'],
  },
  {
    id: 'data-analysis',
    en: ['Lab calibration', 'Exclude an outlier and see how it changes the fitted line.'],
    zh: ['实验数据分析', '剔除一个异常点，观察标准曲线和拟合结果的变化。'],
  },
  {
    id: 'controls-and-layout',
    en: ['Repair intake', 'Fill out a repair form and follow the steps tailored to your answers.'],
    zh: ['维修登记表', '填写送修物品的信息，查看随选项变化的处理步骤。'],
  },
] as const;

const arrow = <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
  <path d="M4 12h16m-7-7 7 7-7 7" />
</svg>;

function GitHub() {
  return <a className="github" href={github} aria-label="GitHub">
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .7C5.6.7.5 5.8.5 12.2c0 5 3.3 9.4 7.9 10.9.6.1.8-.2.8-.6v-2.1c-3.2.7-3.9-1.4-3.9-1.4-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.7 1.3 3.4 1 .1-.7.4-1.3.7-1.5-2.5-.3-5.2-1.3-5.2-5.7 0-1.2.4-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.9 1.2 3.1 0 4.4-2.7 5.4-5.2 5.7.4.4.8 1.1.8 2.1v3.1c0 .4.2.7.8.6a11.5 11.5 0 0 0 7.9-10.9C23.9 5.8 18.4.7 12 .7Z" />
    </svg><span>GitHub</span>
  </a>;
}

function Home() {
  const [language, setLanguage] = useState(initialLanguage);
  const zh = language === 'zh';
  const playground = localizedLink('./playground/', language);
  const docs = localizedLink('./docs/', language);
  const description = zh ? '用 Markdown 写出可交互的公式、图表和控件，导出一个离线可用的 HTML 文件。'
    : 'Write interactive Markdown with live equations, charts and controls. Share a single HTML file that works offline.';
  useEffect(() => {
    document.documentElement.lang = zh ? 'zh-CN' : 'en';
    document.title = zh ? 'Rhemlet — 交互式 Markdown' : 'Rhemlet — Interactive Markdown';
    document.querySelector('meta[name="description"]')?.setAttribute('content', description);
  }, [zh, description]);

  function switchLanguage() {
    const next = zh ? 'en' : 'zh';
    rememberLanguage(next);
    setLanguage(next);
  }

  return <>
    <header id="top">
      <Brand />
      <nav aria-label={zh ? '主导航' : 'Main'}>
        <a href={playground}>Playground</a>
        <a href="#examples">{zh ? '示例' : 'Examples'}</a>
        <a href={docs}>{zh ? '文档' : 'Docs'}</a>
      </nav>
      <div className="utilities">
        <button className="language" type="button" onClick={switchLanguage} lang={zh ? 'en' : 'zh-CN'}
          aria-label={zh ? 'Switch to English' : '切换到中文'}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" /><ellipse cx="12" cy="12" rx="4.2" ry="9.5" /><path d="M2.5 12h19" />
          </svg>{zh ? 'English' : '中文'}
        </button>
        <GitHub />
      </div>
    </header>
    <main>
      <section className="hero" aria-labelledby="headline">
        <div className="landscape" aria-hidden="true" />
        <h1 id="headline">{zh
          ? <><em>会呼吸的</em><br />Markdown</>
          : <>Markdown that<br /><em>comes alive.</em></>}
        </h1>
        <p>{zh ? '在文档里加入滑块、公式和实时图表。' : 'Add live charts, equations, and controls to your documents.'}
          <br />{zh ? '导出一个 HTML 文件，离线也能交互。' : 'Share a single HTML file that works offline.'}</p>
        <div className="actions">
          <a className="primary" href={playground}>{zh ? '打开 Playground' : 'Open Playground'}{arrow}</a>
          <a className="secondary" href={docs}>
            <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 6C9 4 6 4 2 4.8v14C6 18 9 18 12 20c3-2 6-2 10-1.2v-14C18 4 15 4 12 6Zm0 0v14" />
            </svg>{zh ? '阅读文档' : 'Read docs'}
          </a>
        </div>
        <WaveDemo zh={zh} />
      </section>
      <section className="examples" id="examples" aria-labelledby="examples-title">
        <h2 id="examples-title">{zh ? '试试这些示例' : 'Explore examples'}</h2>
        <div className="examples-grid">
          {examples.map((example, index) =>
            <a key={example.id} href={localizedLink('./playground/?example=' + example.id, language)}>
              <div aria-hidden="true" className="figure">
                {index === 0 && <svg viewBox="0 0 224 100">
                  <path className="guide" d="M4 50H220M4 50V20H58V80H112V20H166V80H220V50" />
                  <polyline points={Array.from({ length: 217 }, (_, x) => {
                    const sum = [1,3,5,7,9].reduce((y,n) => y + Math.sin(n*x*Math.PI/54)/n, 0);
                    return (x+4) + ',' + (50 - sum*120/Math.PI);
                  }).join(' ')} />
                </svg>}
                {index === 1 && <svg viewBox="0 0 224 100">
                  <path className="guide" d="M23 7V88H206M149 22V43" />
                  <path d="M25 82 203 15" />
                  {[[39,76],[66,69],[94,54],[123,48],[149,22],[175,28],[198,19]].map(([x,y]) =>
                    <circle key={x} cx={x} cy={y} r="4" fill={x === 149 ? 'none' : 'currentColor'} />)}
                </svg>}
                {index === 2 && <svg viewBox="0 0 224 100">
                  <rect x="39" y="6" width="146" height="88" rx="8" />
                  <path d="M56 26h49M56 44h112M56 62h12v12H56zM82 68h41m20 0h23m-7-7 7 7-7 7" />
                </svg>}
              </div>
              <h3>{example[language][0]}{arrow}</h3>
              <p>{example[language][1]}</p>
            </a>)}
        </div>
      </section>
    </main>
    <footer>
      <Brand />
      <a href={docs}>{zh ? '文档' : 'Docs'}</a>
      <a href="https://marketplace.visualstudio.com/items?itemName=rhemlet.rhemlet-vscode">VS Code<span className="footer-ext-suffix">{zh ? '\u00a0扩展' : '\u00a0extension'}</span></a>
      <a href={`mailto:${contact}`} title={contact}>{zh ? '联系' : 'Contact'}</a>
      <GitHub />
    </footer>
  </>;
}

createRoot(document.getElementById('home')!).render(<Home />);
