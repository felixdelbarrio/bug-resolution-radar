export {};
declare global {
  type RadarFilterValues = Record<string, string | string[]>;
  type RadarFilterExclusions = Record<string, (values: RadarFilterValues) => boolean>;
  interface RadarFilterController { render(): void; close(): void; refresh(): void; enable(enabled: boolean): void }
  interface Window {
    RadarFilters: { create(root: HTMLElement, config: { applied: () => RadarFilterValues; initial: () => RadarFilterValues; all: () => RadarFilterValues; commit: (values: RadarFilterValues, action?: string) => void; prepare?: () => void; choose?: (key: string, values: string[], selected: string) => string[]; alwaysChips?: string[]; fixedChips?: string[]; omitChips?: string[]; excludeWhen?: RadarFilterExclusions }): RadarFilterController };
    RadarBrand: { flags: Record<string,string>; bia: string; icons: Record<string,string> };
    RadarBrandCountry(country: string): string;
  }
}
