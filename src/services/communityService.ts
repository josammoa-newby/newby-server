import * as repo from '../repositories/communityRepository.js';
import * as flow from './communityFlow.js';
import type { CommunityDeps } from './communityFlow.js';
import type { CommentCreateInput, PostCreateInput, PostListQuery, PostPatchInput } from './communityValidation.js';

// 실제 DB 를 연결한다. 흐름은 communityFlow.ts (목으로 테스트). userId 는 인증된 req.user.id 만 받는다.
const deps: CommunityDeps = {
  listLatest: repo.listLatest,
  listSince: repo.listSince,
  findDetail: repo.findDetail,
  postExists: repo.postExists,
  findPostMeta: repo.findPostMeta,
  isBookmarked: repo.isBookmarked,
  insertPost: repo.insertPost,
  updateOwned: repo.updateOwned,
  deleteOwned: repo.deleteOwned,
  toggleReaction: repo.toggleReaction,
  listReactions: repo.listReactions,
  listComments: repo.listComments,
  findComment: repo.findComment,
  insertComment: repo.insertComment,
  deleteCommentOwned: repo.deleteCommentOwned,
  findAuthors: repo.findAuthors,
  now: () => new Date(),
};

export const listPosts = (userId: string, query: PostListQuery) => flow.listPosts(userId, query, deps);
export const getPost = (userId: string, id: string) => flow.getPost(userId, id, deps);
export const createPost = (userId: string, input: PostCreateInput) => flow.createPost(userId, input, deps);
export const updatePost = (userId: string, id: string, patch: PostPatchInput) => flow.updatePost(userId, id, patch, deps);
export const deletePost = (userId: string, id: string) => flow.deletePost(userId, id, deps);
export const toggleReaction = (userId: string, postId: string, emoji: string) => flow.toggleReaction(userId, postId, emoji, deps);
export const listComments = (userId: string, postId: string) => flow.listComments(userId, postId, deps);
export const createComment = (userId: string, postId: string, input: CommentCreateInput) =>
  flow.createComment(userId, postId, input, deps);
export const deleteComment = (userId: string, id: string) => flow.deleteComment(userId, id, deps);
