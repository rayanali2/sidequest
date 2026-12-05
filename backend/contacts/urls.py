from django.urls import path

from contacts import views

urlpatterns = [
    path("contacts", views.contacts_collection, name="contacts"),
    path("contacts/summary", views.contacts_summary, name="contacts-summary"),
    path("contacts/import/csv", views.import_csv, name="contacts-import-csv"),
    path("contacts/import/linkedin", views.import_linkedin, name="contacts-import-linkedin"),
    path("contacts/import/google", views.import_google, name="contacts-import-google"),
]
