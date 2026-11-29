-- Live quiz: the organizer shows questions on a projector, people with the link or QR code answer on their phones.
-- Players only give a nickname (no personal data); the token that identifies a phone is stored as a hash.
CREATE TABLE quizzes (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
 code TEXT NOT NULL UNIQUE CHECK(length(code)=6),
 seconds INTEGER NOT NULL DEFAULT 20 CHECK(seconds BETWEEN 5 AND 120),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN('draft','open','closed')),
 phase TEXT NOT NULL DEFAULT 'lobby' CHECK(phase IN('lobby','question','reveal','finished')),
 current INTEGER NOT NULL DEFAULT -1,
 phase_at TEXT,
 created_by TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE quiz_questions (
 quiz_id TEXT NOT NULL REFERENCES quizzes(id),
 position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 49),
 prompt TEXT NOT NULL CHECK(length(prompt) BETWEEN 1 AND 200),
 options_json TEXT NOT NULL,
 correct INTEGER NOT NULL CHECK(correct BETWEEN 0 AND 3),
 explanation TEXT NOT NULL DEFAULT '' CHECK(length(explanation)<=300),
 PRIMARY KEY(quiz_id,position)
);
CREATE TABLE quiz_players (
 id TEXT PRIMARY KEY,
 quiz_id TEXT NOT NULL REFERENCES quizzes(id),
 token_hash TEXT NOT NULL UNIQUE,
 nickname TEXT NOT NULL CHECK(length(nickname) BETWEEN 1 AND 12),
 nickname_key TEXT NOT NULL,
 created_at TEXT NOT NULL,
 UNIQUE(quiz_id,nickname_key)
);
CREATE TABLE quiz_answers (
 player_id TEXT NOT NULL REFERENCES quiz_players(id),
 quiz_id TEXT NOT NULL,
 position INTEGER NOT NULL,
 choice INTEGER NOT NULL CHECK(choice BETWEEN 0 AND 3),
 correct INTEGER NOT NULL CHECK(correct IN(0,1)),
 points INTEGER NOT NULL CHECK(points BETWEEN 0 AND 1000),
 answered_at TEXT NOT NULL,
 PRIMARY KEY(player_id,position)
);
CREATE INDEX quiz_answers_question ON quiz_answers(quiz_id,position);
-- Joining only while the quiz is open and not finished, at most 300 players per quiz.
CREATE TRIGGER quiz_player_guard BEFORE INSERT ON quiz_players
WHEN NOT EXISTS (SELECT 1 FROM quizzes WHERE id=NEW.quiz_id AND status='open' AND phase<>'finished')
 OR (SELECT COUNT(*) FROM quiz_players WHERE quiz_id=NEW.quiz_id)>=300
BEGIN SELECT RAISE(ABORT,'quiz_join_closed'); END;
-- One answer per question, only to the question the host is showing right now (the server also checks the time limit).
CREATE TRIGGER quiz_answer_guard BEFORE INSERT ON quiz_answers
WHEN NOT EXISTS (SELECT 1 FROM quizzes q JOIN quiz_players p ON p.id=NEW.player_id AND p.quiz_id=q.id
 WHERE q.id=NEW.quiz_id AND q.status='open' AND q.phase='question' AND q.current=NEW.position)
BEGIN SELECT RAISE(ABORT,'quiz_answer_closed'); END;
