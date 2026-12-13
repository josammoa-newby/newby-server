import * as extrasRepo from '../repositories/communityExtrasRepository.js';
import * as repo from '../repositories/communityRepository.js';
import * as flow from './communityExtrasFlow.js';
import type { ExtrasDeps } from './communityExtrasFlow.js';
import type { PageQuery } from './communityExtrasValidation.js';

// 실제 DB 를 연결한다. 흐름은 communityExtrasFlow.ts (목으로 테스트). userId 는 인증된 req.user.id 만 받는다.
const deps: ExtrasDeps = {
  listLatest: repo.listLatest,
  findAuthors: repo.findAuthors,
  postExists: repo.postExists,
  findPostMeta: repo.findPostMeta,
  findComment: repo.findComment,
  toggleHelpful: extrasRepo.toggleHelpful,
  helpfulState: extrasRepo.helpfulState,
  toggleBookmark: extrasRepo.toggleBookmark,
  setAccepted: extrasRepo.setAccepted,
  listSaved: extrasRepo.listSaved,
  listMyComments: extrasRepo.listMyComments,
  mySummary: extrasRepo.mySummary,
};

export const toggleHelpful = (userId: string, commentId: string) => flow.toggleHelpful(userId, commentId, deps);
export const acceptComment = (userId: string, postId: string, commentId: string) =>
  flow.acceptComment(userId, postId, commentId, deps);
export const unaccept = (userId: string, postId: string) => flow.unaccept(userId, postId, deps);
export const toggleBookmark = (userId: string, postId: string) => flow.toggleBookmark(userId, postId, deps);
export const listSaved = (userId: string, query: PageQuery) => flow.listSaved(userId, query, deps);
export const listMyPosts = (userId: string, query: PageQuery) => flow.listMyPosts(userId, query, deps);
export const listMyComments = (userId: string, query: PageQuery) => flow.listMyComments(userId, query, deps);
export const mySummary = (userId: string) => flow.mySummary(userId, deps);
