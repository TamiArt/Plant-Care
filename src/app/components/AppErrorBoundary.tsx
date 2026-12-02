import { Component, type ErrorInfo, type ReactNode } from "react";

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

/**
 * Keeps an unexpected render-time exception from leaving the PWA as a blank page.
 * The technical error is logged for diagnostics; internal details are not shown to users.
 */
export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("PlantCare render failed:", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main
          role="alert"
          className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground"
        >
          <div className="text-4xl" aria-hidden="true">🌿</div>
          <h1 className="text-lg font-semibold">Не удалось загрузить приложение</h1>
          <p className="max-w-sm text-sm text-muted-foreground">
            Произошла непредвиденная ошибка. Ваши сохранённые данные не удалены.
            Попробуйте перезагрузить приложение.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-xl bg-primary px-5 py-3 text-sm font-medium text-primary-foreground"
          >
            Перезагрузить
          </button>
        </main>
      );
    }

    return this.props.children;
  }
}
