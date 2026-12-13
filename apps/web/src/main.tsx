import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import DialogHost from './components/DialogHost';
import ToastHost from './components/ToastHost';
import './i18n';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
      <DialogHost />
      <ToastHost />
    </BrowserRouter>
  </React.StrictMode>,
);
