import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  inline?: boolean;
  title?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('TuxTrade ErrorBoundary caught:', error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let parsedSummary = this.state.message;
    try {
      const parsed = JSON.parse(this.state.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed?.error) {
        parsedSummary = `${parsed.error}${parsed.path ? ` (${parsed.operationType} ${parsed.path})` : ''}`;
      }
    } catch {
      // Plain error message
    }

    const isChunkError = /dynamically imported module|loading chunk|failed to fetch/i.test(parsedSummary);
    const heading = this.props.title || (this.props.inline ? 'Panel failed to load' : 'Something went wrong');

    if (this.props.inline) {
      return (
        <div className="w-full h-full min-h-[220px] flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-[#10151f] border-b border-[#1b2434] flex items-center justify-between">
              <span className="text-xs font-bold text-[#e5404a]">{heading}</span>
              <span className="text-[10px] font-mono-num text-slate-400">
                {isChunkError ? 'Chunk retry available' : 'View error'}
              </span>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-300 leading-relaxed break-words">
                {isChunkError
                  ? 'A view module failed to load over the network. Retry loading this view or refresh the page.'
                  : parsedSummary}
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#5d94e8] hover:bg-[#79a8f0] text-[#05080e] cursor-pointer transition-colors"
                >
                  Retry View
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] hover:border-[#5d94e8] text-slate-200 cursor-pointer transition-colors"
                >
                  Reload App
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[#05080e] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden">
          <div className="px-5 py-3 bg-[#10151f] border-b border-[#1b2434] flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#e5404a]">
              {heading}
            </h2>
            <span className="text-[11px] font-mono-num text-slate-400">TuxTrade Recovery</span>
          </div>
          <div className="p-5 space-y-4">
            <p className="text-xs text-slate-300 leading-relaxed break-words">
              {parsedSummary}
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={this.handleReset}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#5d94e8] hover:bg-[#79a8f0] text-[#05080e] cursor-pointer transition-colors"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] hover:border-[#5d94e8] text-slate-200 cursor-pointer transition-colors"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
