import { supabase } from '../lib/supabase.js';

export interface Profile {
  id: string;
  username: string;
  name: string;
  // 커뮤니티에서 보여주는 이름. 없으면 null (그때는 name 을 보여준다)
  nickname: string | null;
  // 마이페이지에 보여주는 한마디 (최대 30자). 없으면 null
  statusMessage: string | null;
  // 오리 조합 "표정-부리-악세서리" (예: "2-0-5"). 아직 안 골랐으면 null
  avatar: string | null;
  email: string;
  job: string | null;
  workStyle: string | null;
  bossStyle: string | null;
  marketingAgreed: boolean;
  createdAt: string;
}

export interface NewProfile {
  id: string;
  username: string;
  name: string;
  email: string;
  job: string | null;
  workStyle: string | null;
  bossStyle: string | null;
  marketingAgreed: boolean;
}

export class UniqueViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UniqueViolationError';
  }
}

export interface ProfileRow {
  id: string;
  username: string;
  name: string;
  nickname: string | null;
  status_message: string | null;
  avatar: string | null;
  email: string;
  job: string | null;
  work_style: string | null;
  boss_style: string | null;
  marketing_agreed: boolean;
  created_at: string;
}

const COLUMNS =
  'id, username, name, nickname, status_message, avatar, email, job, work_style, boss_style, marketing_agreed, created_at';

export function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    nickname: row.nickname,
    statusMessage: row.status_message,
    avatar: row.avatar,
    email: row.email,
    job: row.job,
    workStyle: row.work_style,
    bossStyle: row.boss_style,
    marketingAgreed: row.marketing_agreed,
    createdAt: row.created_at,
  };
}

export async function findByUsername(username: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select(COLUMNS)
    .eq('username', username.toLowerCase())
    .maybeSingle<ProfileRow>();
  if (error) throw error;
  return data ? toProfile(data) : null;
}

export async function findById(id: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select(COLUMNS)
    .eq('id', id)
    .maybeSingle<ProfileRow>();
  if (error) throw error;
  return data ? toProfile(data) : null;
}

export async function insert(profile: NewProfile): Promise<void> {
  const { error } = await supabase.from('profiles').insert({
    id: profile.id,
    username: profile.username,
    name: profile.name,
    email: profile.email,
    job: profile.job,
    work_style: profile.workStyle,
    boss_style: profile.bossStyle,
    marketing_agreed: profile.marketingAgreed,
  });
  if (error) {
    if (error.code === '23505') throw new UniqueViolationError(error.message);
    throw error;
  }
}

export interface ProfileUpdate {
  name?: string;
  nickname?: string | null;
  statusMessage?: string | null;
  avatar?: string | null;
  job?: string | null;
  workStyle?: string | null;
  bossStyle?: string | null;
  marketingAgreed?: boolean;
}

// 프로필이 없으면 null. 항상 id 로 한정해서 수정한다.
export async function updateById(id: string, update: ProfileUpdate): Promise<Profile | null> {
  const row: Record<string, unknown> = {};
  if (update.name !== undefined) row.name = update.name;
  if (update.nickname !== undefined) row.nickname = update.nickname;
  if (update.statusMessage !== undefined) row.status_message = update.statusMessage;
  if (update.avatar !== undefined) row.avatar = update.avatar;
  if (update.job !== undefined) row.job = update.job;
  if (update.workStyle !== undefined) row.work_style = update.workStyle;
  if (update.bossStyle !== undefined) row.boss_style = update.bossStyle;
  if (update.marketingAgreed !== undefined) row.marketing_agreed = update.marketingAgreed;

  const { data, error } = await supabase
    .from('profiles')
    .update(row)
    .eq('id', id)
    .select(COLUMNS)
    .maybeSingle<ProfileRow>();
  if (error) throw error;
  return data ? toProfile(data) : null;
}
