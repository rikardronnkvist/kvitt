export const errorMessages = {
  invalidJson: 'Ogiltig JSON i förfrågan.',
  internalError: 'Ett internt fel uppstod.',
};

export const notifications = {
  appName: 'Kvitt',
  unknownMember: 'Någon',
  expenseAdded: (creatorName, title, amount, currency) => `${creatorName} lade till "${title}" – ${amount.toLocaleString('sv-SE')} ${currency}`,
  groupMemberJoined: (memberName) => `${memberName} gick med i gruppen`,
};

export const pushMessages = {
  invalidSubscription: 'Ogiltig prenumerationsdata.',
  invalidApp: 'Ogiltig app för prenumerationen.',
};

export const oauthMessages = {
  accessDenied: 'Du nekade appen åtkomst.',
  authorizationRateLimited: 'För många auktoriseringsförsök. Försök igen senare.',
  authorizationRequestExpired: 'Auktoriseringsförfrågan är ogiltig eller har gått ut.',
  authorizationRequestRateLimited: 'För många auktoriseringsförfrågningar. Försök igen senare.',
  authorizationRequestUnavailable: 'Auktoriseringsförfrågan kunde inte sparas. Försök igen.',
  grantMutationRateLimited: 'För många ändringar av anslutna appar. Försök igen senare.',
  grantReadRateLimited: 'För många förfrågningar om anslutna appar. Försök igen senare.',
  grantNotFound: 'Den anslutna appen hittades inte.',
  invalidAccessToken: 'Ogiltig eller utgången OAuth-token.',
  invalidAuthorizationCode: 'Auktoriseringskoden är ogiltig eller har gått ut.',
  invalidAuthorizationRequestHandle: 'Auktoriseringsförfrågan är ogiltig.',
  invalidClient: 'OAuth-klienten kunde inte verifieras.',
  invalidClientAuthentication: 'Klientautentiseringen misslyckades.',
  invalidClientMetadata: 'Klientens registreringsuppgifter är ogiltiga.',
  invalidPkce: 'Kodverifieringen misslyckades.',
  invalidRefreshToken: 'Uppdateringstoken är ogiltig eller har gått ut.',
  invalidRedirectUri: 'Klientens omdirigeringsadress är inte registrerad.',
  invalidRequest: 'OAuth-förfrågan är ogiltig.',
  invalidScope: 'Ett eller flera begärda behörighetsområden är ogiltiga.',
  invalidTarget: 'Den begärda resursen är ogiltig.',
  missingScope: 'Din OAuth-token saknar behörighet för den här åtgärden.',
  metadataRateLimited: 'För många förfrågningar om OAuth-konfiguration. Försök igen senare.',
  registrationRateLimited: 'För många klientregistreringar. Försök igen senare.',
  tokenRateLimited: 'För många tokenförfrågningar. Försök igen senare.',
  unsupportedGrantType: 'Den begärda typen av tokenutfärdande stöds inte.',
  unsupportedResponseType: 'Endast auktoriseringskod stöds.',
};

// Default descriptions seeded for the built-in expense categories, keyed by category name.
// Admins can change them afterwards; seeding only fills in empty descriptions.
export const defaultCategoryDescriptions = {
  Övrigt: 'Allt som inte passar i någon annan kategori, till exempel presenter, biljetter, hyrd utrustning och avgifter.',
  Bil: 'Milersättning för körning med egen bil. Anges antal mil räknas beloppet fram från gruppens milersättning, annars anges beloppet direkt. Parkering, tullar, bränsle och laddning hör inte hit.',
  Resa: 'Resekostnader utöver egen bils milersättning, till exempel tåg, flyg, buss, taxi, hyrbil, parkering, vägtullar, färjor och bränsle eller laddning.',
  Mat: 'Måltider och livsmedel, som restaurang, café, take-away och matinköp.',
  Dryck: 'Dryck som köps separat från mat, till exempel bar, vin, öl och systembolaget.',
  Boende: 'Övernattningar, som hotell, stuga, vandrarhem och Airbnb, inklusive tillägg som frukost eller extrasäng som ingår i bokningen.',
};

export const expenseMessages = {
  invalidDistanceForCar: 'Antal mil för kategorin Bil måste vara ett heltal större än 0.',
};

export const groupMembershipMessages = {
  groupNotFound: 'Gruppen hittades inte.',
  noGroupAccess: 'Du har inte åtkomst till den här gruppen.',
  authenticationRequired: 'Saknar giltig autentisering.',
  onlyOwnerCanRemoveMembers: 'Endast gruppens ägare kan ta bort medlemmar.',
  onlyOwnerCanChangeTheme: 'Endast gruppens ägare kan ändra färgtema.',
  ownerCannotBeRemoved: 'Gruppens ägare kan inte tas bort.',
  ownerCannotLeave: 'Gruppens ägare kan inte lämna gruppen.',
  membershipNotFound: 'Medlemskapet hittades inte.',
  lastMemberCannotBeRemoved: 'Den sista medlemmen kan inte tas bort.',
  lastMemberCannotLeave: 'Den sista medlemmen kan inte lämna gruppen.',
  memberBalanceNotZero: 'Medlemmen måste ha balans 0 för att kunna tas bort.',
  ownBalanceNotZero: 'Du måste ha balans 0 för att kunna lämna gruppen.',
  formerMemberBalanceChanged: 'Ändringen skulle påverka balansen för en person som inte längre är medlem i gruppen.',
  tripGroupCannotBeArchived: 'En grupp som är kopplad till en resa kan inte arkiveras i Kvitt.',
};

export const inviteMessages = {
  invalidOrExpired: 'Inbjudningslänken har gått ut eller är ogiltig.',
};

export const passkeyMessages = {
  invalidRpId: 'Ogiltig passkey-adress.',
  invalidRegistration: 'Ogiltiga registreringsuppgifter.',
  phoneAlreadyRegistered: 'Telefonnumret är redan registrerat. Logga in i stället.',
  registrationDenied: 'Registrering är inte tillgänglig med den här länken.',
  devboxOnly: 'Hittades inte.',
  devboxPasskey: (id) => `Devbox #${id} (inte en riktig Passkey)`,
  recoveryExpired: 'Återhämtningslänken har gått ut eller redan använts.',
  recoveryDetailsConfirmationRequired: 'Bekräfta dina uppgifter innan du registrerar en passkey.',
};

export const tripMessages = {
  notFound: 'Resan hittades inte.',
  invalidData: 'Ogiltiga uppgifter för resan.',
  invalidDateRange: 'Slutdatum måste vara samma dag som eller efter startdatum.',
  adminRequired: 'Endast resans administratörer kan göra detta.',
  descriptionOwnerRequired: 'Endast resans ägare kan redigera beskrivningen.',
  notesChanged: 'Anteckningarna har ändrats av någon annan. Kopiera din text och öppna redigeringen igen.',
  notProposal: 'Resan är redan bekräftad.',
  alreadyConfirmed: 'Resan är redan bekräftad.',
  dateOptionNotFound: 'Datumförslaget hittades inte.',
  placeNotFound: 'Platsen hittades inte.',
  placeOrderChanged: 'Platslistan har ändrats. Ladda om och försök igen.',
  placeWeatherLimit: 'Högst tre platser kan visa väderprognos.',
  placeMainRequired: 'Välj ett annat huvudresmål innan du ändrar detta.',
  listNotFound: 'Listan hittades inte.',
  listItemNotFound: 'Saken hittades inte.',
  listOrderChanged: 'Listan har ändrats. Ladda om och försök igen.',
  placeResolveFailed: 'Kunde inte läsa ut en plats från länken',
  placeholderCannotEdit: 'Platshållare kan inte lägga till platser.',
  voteNeedsMultipleDates: 'Omröstning kräver minst två datumförslag.',
  notInterestedCannotVote: 'Du kan inte rösta på datum när du har markerat att du inte är intresserad.',
  participantNotFound: 'Deltagaren hittades inte.',
  lastAdmin: 'Resan måste ha minst en administratör.',
  creatorMustBeInterested: 'Resans skapare måste vara intresserad.',
  groupArchived: 'Gruppen är arkiverad och skrivskyddad.',
  groupOwnerRequired: 'Endast gruppens skapare kan byta namn på resan.',
  archiveGroupOwnerRequired: 'Endast gruppens skapare kan arkivera eller återaktivera resan.',
  archived: 'Resan är arkiverad och skrivskyddad.',
  openBalances: 'Resan kan bara arkiveras när allas balans i Kvitt-gruppen är 0.',
  confirmNeedsSelf: 'Du måste själv vara med på resan för att kunna bekräfta den.',
  confirmUnknownParticipant: 'Alla valda deltagare måste vara anmälda till resan.',
  confirmNeedsDates: 'Välj ett datumförslag eller ange start- och slutdatum.',
  deleteRequiresArchive: 'Resan måste vara arkiverad innan den kan raderas.',
  deleteGroupOwnerRequired: 'Endast gruppens skapare kan radera den kopplade resan.',
  invalidInvite: 'Inbjudningslänken har gått ut eller är ogiltig.',
  weatherUnavailable: 'Väderprognosen är tillfälligt otillgänglig.',
  rateLimited: 'För många anrop. Försök igen om en stund.',
};
