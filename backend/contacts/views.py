from django.db.models import Count, Q
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.decorators import api_view, parser_classes
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from contacts import importers
from contacts.models import Contact
from contacts.serializers import (
    ContactCreateSerializer,
    ContactSerializer,
    ContactSummarySerializer,
    FileUploadSerializer,
    GoogleImportSerializer,
    ImportResultSerializer,
)
from contacts.services import delete_contacts
from questmaster import enrichment

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
LIST_LIMIT = 200

DeleteResult = inline_serializer(
    name="ContactsDeleted",
    fields={"deleted": serializers.IntegerField(), "escalated_routes": serializers.IntegerField()},
)
SOURCE_PARAM = OpenApiParameter("source", OpenApiTypes.STR, enum=Contact.Source.values, description="Only this source")


@extend_schema(
    methods=["GET"],
    operation_id="contacts_list",
    parameters=[OpenApiParameter("search", OpenApiTypes.STR, description="Name, title or company")],
    responses=ContactSerializer(many=True),
)
@extend_schema(
    methods=["POST"], operation_id="contacts_create", request=ContactCreateSerializer, responses=ImportResultSerializer
)
@extend_schema(methods=["DELETE"], operation_id="contacts_delete", parameters=[SOURCE_PARAM], responses=DeleteResult)
@api_view(["GET", "POST", "DELETE"])
def contacts_collection(request: Request) -> Response:
    """GET: search my contacts. POST: add one by hand (merged like any import). DELETE: hard delete,
    all or one source (GOOGLE, LINKEDIN, CSV, MANUAL)."""
    if request.method == "GET":
        contacts = Contact.objects.filter(owner=request.user).order_by("display_name")
        if search := request.query_params.get("search", "").strip():
            contacts = contacts.filter(
                Q(display_name__icontains=search) | Q(title__icontains=search) | Q(company__icontains=search)
            )
        return Response(ContactSerializer(contacts[:LIST_LIMIT], many=True).data)

    if request.method == "POST":
        serializer = ContactCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        record, error = importers.validate_record(serializer.validated_data)
        if error:
            raise ValidationError({"contact": [error]})
        result = importers.upsert_records(request.user, [record], Contact.Source.MANUAL)
        return Response(result.as_dict(), status=status.HTTP_201_CREATED)

    source = request.query_params.get("source")
    if source and source not in Contact.Source.values:
        raise ValidationError({"source": [f"Must be one of {', '.join(Contact.Source.values)}."]})
    return Response(delete_contacts(request.user, source))


@extend_schema(operation_id="contacts_summary", responses=ContactSummarySerializer)
@api_view(["GET"])
def contacts_summary(request: Request) -> Response:
    """Counts per source for the onboarding wizard."""
    contacts = Contact.objects.filter(owner=request.user)
    by_source = {row["source"]: row["n"] for row in contacts.values("source").annotate(n=Count("id"))}
    return Response(
        {"total": contacts.count(), "by_source": by_source, "enriched": contacts.exclude(public_profile=None).count()}
    )


def _read_upload(request: Request) -> str:
    serializer = FileUploadSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    upload = serializer.validated_data["file"]
    if upload.size > MAX_UPLOAD_BYTES:
        raise ValidationError({"file": ["That file is over 5 MB."]})
    try:
        return importers.decode_upload(upload.read())
    except importers.ContactImportError as exc:
        raise ValidationError({"file": [str(exc)]}) from exc


def _import(request: Request, parse, source: str) -> Response:
    text = _read_upload(request)
    try:
        records, errors = parse(text)
    except importers.ContactImportError as exc:
        raise ValidationError({"file": [str(exc)]}) from exc
    result = importers.upsert_records(request.user, records, source, errors)
    enrichment.start(request.user)  # background: public work profiles, if the Scout allowed it
    return Response(result.as_dict())


@extend_schema(
    operation_id="contacts_import_csv",
    request={"multipart/form-data": FileUploadSerializer},
    responses=ImportResultSerializer,
)
@api_view(["POST"])
@parser_classes([MultiPartParser, FormParser])
def import_csv(request: Request) -> Response:
    """Generic CSV. Header: name,email,phone,title,company,profile_url,tags (tags ';'-separated; only name
    is required). Bad rows are reported, not silently dropped."""
    return _import(request, importers.parse_generic_csv, Contact.Source.CSV)


@extend_schema(
    operation_id="contacts_import_linkedin",
    request={"multipart/form-data": FileUploadSerializer},
    responses=ImportResultSerializer,
)
@api_view(["POST"])
@parser_classes([MultiPartParser, FormParser])
def import_linkedin(request: Request) -> Response:
    """LinkedIn Connections.csv (note lines before the header are skipped)."""
    return _import(request, importers.parse_linkedin_csv, Contact.Source.LINKEDIN)


@extend_schema(operation_id="contacts_import_google", request=GoogleImportSerializer, responses=ImportResultSerializer)
@api_view(["POST"])
@parser_classes([JSONParser])
def import_google(request: Request) -> Response:
    """Saved contacts + "other contacts" via the Google People API, using the provider token once."""
    serializer = GoogleImportSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    try:
        records = importers.fetch_google_contacts(serializer.validated_data["provider_token"])
    except importers.ContactImportError as exc:
        raise ValidationError({"provider_token": [str(exc)]}) from exc
    result = importers.upsert_records(request.user, records, Contact.Source.GOOGLE)
    enrichment.start(request.user)
    return Response(result.as_dict())
