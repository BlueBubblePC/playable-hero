// Copy this file to demo-adapters/bindings.ts in the SwiftCalc project.
// Match src/App.tsx exactly. The converter declares this prop even though
// the pinned version performs its unit conversions with local functions.
import { useCalculator } from '../src/hooks/useCalculator';

export function useDemoProps() {
  const { calculate } = useCalculator();
  return { calculate };
}
