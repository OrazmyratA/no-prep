import { LanguageService } from '../../core/language';
import { GameFinishRanking } from '../../shared/game-finish-overlay';

export const MAX_TEAMS = 3;
export const TEAM_COLORS = ['#ef4444', '#3b82f6', '#22c55e'];

export const MEDALS = ['🥇', '🥈', '🥉'];

export interface TeamScore {
  name: string;
  color: string;
  value: number;
  /** What the podium shows, when it is more than the number. */
  score?: string;
}

/** Highest first. Equal scores share a place, so a draw puts everyone on the top step. */
export function scoreRankings(teams: TeamScore[]): GameFinishRanking[] {
  let position = 0;
  let last: number | null = null;
  return [...teams].sort((a, b) => b.value - a.value).map(({ name, color, value, score }) => {
    if (value !== last) position++;
    last = value;
    return { position, name, color, score: score ?? value };
  });
}

/** "Red Team wins!", or "It's a draw!" when the top step is shared. */
export function winnerTitle(langService: Pick<LanguageService, 'translate'>, rankings: GameFinishRanking[]): string {
  const winners = rankings.filter(ranking => ranking.position === 1);
  return winners.length === 1
    ? langService.translate('gameTeamWins', { team: winners[0].name })
    : langService.translate('gameDraw');
}

export function clampTeamCount(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_TEAMS, Math.max(1, Math.round(value)));
}

export interface TeamFinish {
  team: number;
  /** 1 for the first team to finish, and so on. */
  place: number | null;
  stars: number;
}

/** Teams that play at their own speed are ranked by who finished first; stars don't change it. */
export function finishOrderRankings(teams: TeamFinish[], teamName: (team: number) => string): GameFinishRanking[] {
  return [...teams]
    .sort((a, b) => (a.place ?? 0) - (b.place ?? 0))
    .map(({ team, place, stars }) => ({
      position: place ?? undefined,
      name: teamName(team),
      score: `⭐ ${stars}`,
      color: TEAM_COLORS[team]
    }));
}
