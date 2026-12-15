from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

# Scope allows read-only access to your Drive
SCOPES = ['https://www.googleapis.com/auth/drive.readonly']

def main():
    # Start OAuth flow
    flow = InstalledAppFlow.from_client_secrets_file('credentials.json', SCOPES)
    creds = flow.run_local_server(port=8080)

    # Build Drive service
    service = build('drive', 'v3', credentials=creds)

    # List first 10 files from your Drive
    results = service.files().list(
        pageSize=10,
        fields="files(id, name, mimeType)"
    ).execute()

    items = results.get('files', [])
    if not items:
        print("No files found.")
    else:
        print("Your Drive files:")
        for item in items:
            print(f"{item['name']} ({item['id']})")

if __name__ == "__main__":
    main()
