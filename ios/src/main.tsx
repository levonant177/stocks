import './nativeBridge';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
import './ios.css';

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, paddingTop: 'calc(24px + env(safe-area-inset-top))', fontFamily: '-apple-system, sans-serif', color: '#111', background: '#fff', minHeight: '100vh' }}>
          <h2 style={{ marginBottom: 8 }}>Ошибка интерфейса</h2>
          <pre style={{ background: '#f3f4f6', padding: 12, borderRadius: 10, whiteSpace: 'pre-wrap', fontSize: 12 }}>
            {String(this.state.error?.stack || this.state.error?.message || this.state.error)}
          </pre>
          <button style={{ marginTop: 12, padding: '10px 18px' }} onClick={() => window.location.reload()}>
            Перезагрузить
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
