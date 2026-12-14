// A refusal the player can act on; the pages map each code to a message in
// messages/fr.json (Game.errors). Anything else is a server error.
export type GameErrorCode =
  | 'noPack'
  | 'tooFast'
  | 'noDuplicate'
  | 'notEnoughCoins'
  | 'nothingToRepair'
  | 'tradesClosed'
  | 'notFriends'
  | 'tradeEmpty'
  | 'tradeTooBig'
  | 'tradeUnavailable'
  | 'tooManyOffers'
  | 'tradeOver'
  | 'auctionsClosed'
  | 'auctionUnavailable'
  | 'auctionPrice'
  | 'auctionDuration'
  | 'tooManyAuctions'
  | 'auctionOver'
  | 'auctionHasBids'
  | 'ownAuction'
  | 'bidTooLow'
  | 'bidTooHigh'
  | 'bidOverCoins'
  | 'wishOwned'
  | 'wishFull'
  | 'wishUnavailable'
  | 'fusionClosed'
  | 'notEnoughDuplicates'
  | 'challengeNotDone'
  | 'challengeOver'
  | 'riddleOver'
  | 'riddleChoice'
  | 'riddleNotStarted'
  | 'geoOver'
  | 'geoRound'
  | 'geoNotStarted'
  | 'practiceExpired'
  | 'practiceTooFast';

export class GameError extends Error {
  constructor(readonly code: GameErrorCode) {
    super(code);
  }
}
