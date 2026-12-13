import { supabase } from '../lib/supabase.js';

// 완료한(done = true) 미션 총 개수. 모든 쿼리는 user_id 로 한정한다. (service role 이라 RLS 가 막아주지 않는다)
export async function countCompletedMissions(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('missions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('done', true);
  if (error) throw error;
  return count ?? 0;
}
