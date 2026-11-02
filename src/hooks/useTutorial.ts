import { useState } from 'react';
import { loadPreference, savePreference } from '../lib/preferences';
import { parseTutorialState, type TutorialState } from '../lib/tutorial';

const TUTORIAL_KEY = 'tutorial';

/** Which tutorial pop-ups this browser has seen, remembered across visits. */
export function useTutorialState(): [TutorialState, (state: TutorialState) => void] {
  const [state, setState] = useState(() => parseTutorialState(loadPreference(TUTORIAL_KEY)));
  function update(next: TutorialState) {
    savePreference(TUTORIAL_KEY, JSON.stringify(next));
    setState(next);
  }
  return [state, update];
}
