// Comptes administrateurs : sert UNIQUEMENT à afficher les outils d'admin dans l'interface.
// La vraie sécurité est dans firestore.rules (même adresse + email vérifié).
export const ADMIN_EMAILS: readonly string[] = ['ahmed.hajsaid@supcom.tn'];
