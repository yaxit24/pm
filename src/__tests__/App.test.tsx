import '@testing-library/jest-dom';
import { render } from '@testing-library/react';
import App from '../renderer/App';

beforeAll(() => {
  (window as any).electron = {
    ipcRendererProxy: { invoke: () => Promise.resolve(''), on: () => () => {} },
    platform: 'darwin',
    osVersion: '14.0',
    enableLoopbackAudio: () => Promise.resolve(),
    disableLoopbackAudio: () => Promise.resolve(),
    showOnlyMeetingDetectorWindow: false,
  };
});

describe('App', () => {
  it('should render', () => {
    expect(render(<App />)).toBeTruthy();
  });
});
