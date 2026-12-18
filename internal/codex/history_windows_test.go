package codex

import "testing"

func TestHistoryWindowsPaths(t *testing.T) {
	dirs := historyFolders{chat: `C:\Nexora\chat`, project: `C:\Work\Site`, defaultProject: `\\server\share\default`}
	for _, tt := range []struct {
		path           string
		project, other bool
		name           string
	}{
		{`\\?\C:\Nexora\chat`, false, false, ""},
		{`\\?\c:\work\Site`, true, false, "Site"},
		{`\\?\C:\Elsewhere\Site`, true, true, "Site"},
		{`\\?\UNC\server\share\default`, true, true, ""},
	} {
		row, ok := dirs.entry(historyRecord{ID: "saved", Cwd: tt.path})
		if !ok || row.Project != tt.project || row.OtherProject != tt.other || row.ProjectName != tt.name {
			t.Errorf("%s: %+v", tt.path, row)
		}
	}
}
