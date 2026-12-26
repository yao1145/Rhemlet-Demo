import { createRoot } from 'react-dom/client';
import App from './app/App';
import '@rhemlet/engine/styles.css';
import '@rhemlet/editor/styles.css';
import './app/styles.css';
import './app/author.css';
createRoot(document.getElementById('root')!).render(<App />);
