Set shell = CreateObject("WScript.Shell")
Set fileSystem = CreateObject("Scripting.FileSystemObject")

batchPath = fileSystem.BuildPath(fileSystem.GetParentFolderName(WScript.ScriptFullName), "Inventory.bat")
exitCode = shell.Run("""" & batchPath & """", 0, True)

If exitCode <> 0 Then
    MsgBox "Avitch Inventory could not start. Check MySQL and ensure port 3000 is available.", vbExclamation, "Avitch Inventory"
End If
