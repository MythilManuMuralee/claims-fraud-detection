/** Review band for a score: above 75 raises an alert, 60 to 75 is worth a look, below 60 is low. */
export function riskOf(score: number) {
  return score > 75 ? 'high' : score >= 60 ? 'watch' : 'low'
}
