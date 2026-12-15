package profiles

import "testing"

func TestPreferencesReopen(t *testing.T) {
	root := t.TempDir()
	t.Setenv("LOCALAPPDATA", root)
	t.Setenv("XDG_DATA_HOME", root)
	s := NewStartup()
	closeSession, err := Start(s)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if closeSession != nil {
			closeSession()
		}
	}()
	p, err := Chat(s)
	if err != nil {
		t.Fatal(err)
	}
	p.Owner, p.Email = "one", "one@example.org"
	if err = p.Save(); err != nil {
		t.Fatal(err)
	}
	if err = s.SaveNotes([]string{"текст"}); err != nil {
		t.Fatal(err)
	}
	if s.CountryEnabled() {
		t.Fatal("определение страны включено по умолчанию")
	}
	if err = s.SetCountry(true); err != nil {
		t.Fatal(err)
	}
	if err = s.SetNotifications(false); err != nil {
		t.Fatal(err)
	}
	closeSession()
	closeSession = nil
	s = NewStartup()
	closeSession, err = Start(s)
	if err != nil {
		t.Fatal(err)
	}
	if !s.CountryEnabled() || s.NotificationsEnabled() || len(s.Notes()) != 1 {
		t.Fatal("настройки или заметки потеряны")
	}
}
