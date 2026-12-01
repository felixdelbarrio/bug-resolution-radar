export {};
declare global {
  interface Window {
    RadarResponsive: {
      isCompact(): boolean;
      subscribe(callback: () => void): () => void;
      bindNavigation(nav: HTMLElement): () => void;
      chartLayout<T extends object>(layout: T, compact?: boolean): T;
    };
  }
}
