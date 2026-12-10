import { supabase } from '../lib/supabase.js';

// DB 연결 확인용 가장 가벼운 쿼리. profiles 에서 행 하나를 head 로 조회하며 데이터는 받지 않는다
export async function pingDb(timeoutMs: number): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .select('id', { head: true })
    .limit(1)
    .abortSignal(AbortSignal.timeout(timeoutMs));
  if (error) throw error;
}
