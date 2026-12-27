import type { Question, QuestionSummary } from '../src/api/types';
import { boards } from './store';

// Each saved question uses its dashboard card's exact filters, drawing and source.
export const questions = boards.flatMap(board => board.widgets.flatMap(card => {
  const { question, chart_type, title, visual_config } = card;
  if (!question || chart_type === 'heading' || chart_type === 'text') return [];
  const summary: QuestionSummary = {
    id: question.id, title, chart_type, folder_id: board.folder_id, project_id: 1,
    updated_at: '2026-12-01 08:00:00', dashboard_count: 1,
  };
  const detail: Question = {
    id: summary.id, title, chart_type, folder_id: summary.folder_id, project_id: summary.project_id,
    filters: board.filters, visual_config, can_build: false, lock: null,
    dashboards: [{ id: board.id, folder_id: board.folder_id, title: board.title }],
    hidden_dashboards: 0, trashed_dashboards: 0,
  };
  return [{ summary, detail, card }];
}));
