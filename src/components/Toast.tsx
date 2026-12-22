import { useEffect, useState } from 'react';
import { subscribeToast } from './toastStore';

export function Toast() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => subscribeToast(setMsg), []);
  return <div className={'toast' + (msg ? ' show' : '')}>{msg}</div>;
}
