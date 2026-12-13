import { supabase } from '../lib/supabase.js';
import { supabaseAnon } from '../lib/supabaseAnon.js';
import * as profileRepository from '../repositories/profileRepository.js';
import * as flow from './accountFlow.js';
import type { AccountDeps } from './accountFlow.js';

// 실제 인증 서버를 연결한다. 흐름은 accountFlow.ts (목으로 테스트). userId 는 인증된 req.user.id 만 받는다.
const deps: AccountDeps = {
  async findLoginEmail(userId) {
    return (await profileRepository.findById(userId))?.email ?? null;
  },
  // 로그인(signInWithPassword)과 같은 방식으로 확인한다. 만든 세션은 저장하지 않고 버린다. (persistSession: false)
  async verifyPassword(email, password) {
    const { data, error } = await supabaseAnon.auth.signInWithPassword({ email, password });
    if (error || !data.session) {
      if (error?.code === 'invalid_credentials') return false;
      throw error ?? new Error('Sign-in returned no session');
    }
    return true;
  },
  async deleteAuthUser(userId) {
    const { error } = await supabase.auth.admin.deleteUser(userId);
    if (error) throw error;
  },
};

export const deleteAccount = (userId: string, password: string) => flow.deleteAccount(userId, password, deps);
