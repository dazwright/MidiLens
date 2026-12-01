/**
 * @file main.tsx
 * @description Standard web-app React entry point mounting the full `App` shell (Simulator +
 * Code Explorer + Logic Pro Guide) onto `#root`.
 */

import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);
