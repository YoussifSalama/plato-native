import { RULES } from './v3-session.service';

// Owner 27 Dec (the Raya form asked "Country", "Date of Birth Day", "Degree"): the model derives the shape a field wants
// from the seeker's data and never asks for a fact that is anywhere in it. These lines must stay in the rules.
describe('v3 RULES: never ask what the data already holds', () => {
  it.each([
    "Never ask for a fact present anywhere in the seeker's data, in any shape",
    'Dates split into parts (Day / Month / Year boxes or drop-downs, "Date of Birth Day") take the parts of the full date',
    'Country / country of residence / where you live = Country of residence',
    'nationality / citizenship = Nationality, as the country or as its demonym',
    'a country-code or dial-code picker beside the phone = Phone country code',
    'Degree / education level / qualification = Highest degree, mapped onto the closest option that is still true',
    'never a higher level',
    'Only when no option fits the fact is it a question for the seeker.',
    "A fact the seeker's data states (date of birth, gender, nationality, residence, marital or military status, a licence) is filled from it like any other.",
    "a fact anywhere in the seeker's data, in any shape, is never such a field",
  ])('%s', (line) => expect(RULES).toContain(line));

  it('the question bank is searched before anything is asked', () => {
    expect(RULES).toContain(
      'search them with the tool search_saved_answers. Before any field becomes a question for the seeker (a placeholder or an ASK), call it',
    );
    expect(RULES).toContain(
      "Ask the seeker only when neither the seeker's data nor the tool has the answer.",
    );
    expect(RULES).not.toContain('Answered before');
  });

  it('no longer calls the profile a fallback for a few named things only', () => {
    expect(RULES).not.toContain('the account profile only a fallback');
  });
});
