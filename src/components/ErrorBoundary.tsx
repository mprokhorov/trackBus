import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { errorMessage: null };

  static getDerivedStateFromError(error: Error): State {
    return { errorMessage: error?.message || String(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[trackBus] Render error:', error, info);
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="fatal-error-screen" role="alert">
          <div className="fatal-error-card">
            <h2>Не удалось открыть карту</h2>
            <p className="fatal-error-detail">{this.state.errorMessage}</p>
            <button
              type="button"
              className="fatal-error-btn"
              onClick={() => window.location.reload()}
            >
              Перезагрузить страницу
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
