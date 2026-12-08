import { createFrameChallengeHelper, isLinuxDoChallengeFrame, isSubFrameWindow } from './cf-helper.js';
import { startLinuxDoRunner } from './runner.js';

const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

const isChallengeFrameContext = isLinuxDoChallengeFrame(pageWindow);
const isLinuxDoTopContext = pageWindow.location && pageWindow.location.hostname === 'linux.do' && !isSubFrameWindow(pageWindow);

if (isChallengeFrameContext) {
  createFrameChallengeHelper(pageWindow).start();
} else if (isLinuxDoTopContext) {
  startLinuxDoRunner(pageWindow);
}
